/**
 * Builds the CLI (dist/atm.js), the library (dist/index.js + index.d.ts + types.d.ts) and the Worker entries (dist/worker.js
 * + worker.d.ts, the `atm/worker` subpath; dist/cloud.js + cloud.d.ts, the `atm/cloud` subpath), each one file with the
 * engine bundled in. The declarations must import nothing but ./types.js, so a consumer needs no engine, zod or
 * @autumn/shared types. `worker.d.ts` and `cloud.d.ts` are the declarations of the modules `src/worker.ts` and
 * `src/cloud.ts` re-export, inlined into one file (they import only `../types.js` and each other).
 * Usage: bun build.ts [outDir]
 */
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";

const here = import.meta.dir;
const outDir = resolve(process.argv[2] ?? join(here, "dist"));

const bundle = async (entry: string, target: "bun" | "node", name: string) => {
	const result = await Bun.build({
		entrypoints: [join(here, entry)],
		target,
		format: "esm",
		naming: name,
		outdir: outDir,
	});
	if (!result.success)
		throw new AggregateError(result.logs, `bundling ${entry} failed`);
};

await bundle("src/bin.ts", "bun", "atm.js");
await bundle("src/index.ts", "node", "index.js");
await bundle("src/worker.ts", "node", "worker.js");
await bundle("src/cloud.ts", "node", "cloud.js");

const LOCAL_IMPORT =
	/^import\s+(?:type\s+)?\{([^}]*)\}\s+from\s+"([^"]+)";?\n/gm;
const LOCAL_REEXPORT = /^export\s+\*\s+from\s+"([^"]+)";?\n/gm;
/** `export { a, b } from "./x.js"`: the names are declared (and exported) in the inlined file. */
const LOCAL_NAMED_REEXPORT =
	/^export\s+(?:type\s+)?\{([^}]*)\}\s+from\s+"(\.[^"]+)";?\n/gm;
/** `import("./x.js").Name` in an inferred type: the name, once the file is inlined. */
const LOCAL_TYPE_IMPORT = /import\("(\.[^"]+)"\)\.([A-Za-z_$][\w$]*)/g;

/** A value declaration the inlined entry exports: `export declare const|function|class name`. */
const DECLARED_VALUE =
	/^export declare (const|function|class) ([A-Za-z_$][\w$]*)/gm;

/** One declaration file from an entry's `.d.ts` and the local ones it imports or re-exports, in dependency order. */
const inlineDeclarations = async (root: string, entry: string) => {
	const typesFile = join(root, "types.d.ts");
	const seen = new Set<string>();
	const bodies: string[] = [];
	const typeNames = new Set<string>();
	/** What the entry itself re-exports from ./types.js: kept as an export, not only imported. */
	const reexportedTypes = new Set<string>();
	/** `import type { A as B }` from a local file that is inlined (not ./types.js): the alias is declared where it is used. */
	const aliases = new Set<string>();
	const visit = async (file: string): Promise<void> => {
		if (seen.has(file)) return;
		seen.add(file);
		let text = await readFile(file, "utf8");
		const followed: string[] = [];
		const follow = (
			names: string | null,
			specifier: string,
			reexporting = false,
		) => {
			const target = resolve(
				dirname(file),
				specifier.replace(/\.js$/, ".d.ts"),
			);
			if (target !== typesFile) {
				followed.push(target);
				for (const name of (names ?? "").split(",")) {
					const [original, alias] = name
						.trim()
						.replace(/^type\s+/, "")
						.split(/\s+as\s+/);
					if (original && alias) aliases.add(`type ${alias} = ${original};`);
				}
				return;
			}
			for (const name of (names ?? "").split(",")) {
				const bare = name.trim().replace(/^type\s+/, "");
				if (bare) typeNames.add(bare);
				if (bare && reexporting && file === entry) reexportedTypes.add(bare);
			}
		};
		text = text
			.replace(LOCAL_IMPORT, (_all, names, specifier) => {
				if (specifier.startsWith(".")) follow(names, specifier);
				return specifier.startsWith(".") ? "" : _all;
			})
			.replace(LOCAL_REEXPORT, (_all, specifier) => {
				follow(null, specifier);
				return "";
			})
			.replace(LOCAL_NAMED_REEXPORT, (_all, names, specifier) => {
				follow(names, specifier, true);
				return "";
			})
			.replace(LOCAL_TYPE_IMPORT, (_all, specifier, name) => {
				follow(name, specifier);
				return name;
			});
		for (const target of followed) await visit(target);
		bodies.push(text.trim());
	};
	await visit(entry);
	const header = `import type { ${[...typeNames].sort().join(", ")} } from "./types.js";`;
	const alreadyExported = (name: string) =>
		bodies.some((body) =>
			new RegExp(`^export type \\{[^}]*\\b${name}\\b[^}]*\\}`, "m").test(body),
		);
	for (const name of [...reexportedTypes])
		if (alreadyExported(name)) reexportedTypes.delete(name);
	const reexport =
		reexportedTypes.size > 0
			? `\nexport type { ${[...reexportedTypes].sort().join(", ")} } from "./types.js";\n`
			: "";
	const aliasDeclarations =
		aliases.size > 0 ? `${[...aliases].join("\n")}\n\n` : "";
	return `${header}\n\n${aliasDeclarations}${bodies.filter(Boolean).join("\n\n")}\n${reexport}`;
};

/**
 * The inlined declarations declare every helper of the modules `src/cloud.ts` re-exports from, and `export` them all.
 * `cloud.js` exports far fewer values, so a declaration of one it lacks would type-check and fail to import. Keep the
 * `export` only on the values the built `cloud.js` has; `export {}` stops the rest from being exported implicitly.
 */
const exportOnlyBuilt = async (text: string): Promise<string> => {
	const built = new Set(Object.keys(await import(join(outDir, "cloud.js"))));
	const kept = text.replace(
		DECLARED_VALUE,
		(all, kind: string, name: string) =>
			built.has(name) ? all : `declare ${kind} ${name}`,
	);
	return `${kept}\nexport {};\n`;
};

const declarations = await mkdtemp(join(tmpdir(), "atm-dts-"));
const tsc = Bun.spawnSync(
	[
		process.execPath,
		require.resolve("typescript/bin/tsc"),
		"-p",
		join(here, "tsconfig.json"),
		"--noEmit",
		"false",
		"--declaration",
		"--emitDeclarationOnly",
		"--outDir",
		declarations,
	],
	{ stdout: "inherit", stderr: "inherit" },
);
if (tsc.exitCode !== 0) throw new Error("declaration emit failed");

const declarationRoot = join(declarations, "atm/src");
const INLINED_ENTRIES = ["worker.d.ts", "cloud.d.ts"];
for (const file of ["index.d.ts", "types.d.ts", ...INLINED_ENTRIES]) {
	let text = INLINED_ENTRIES.includes(file)
		? await inlineDeclarations(declarationRoot, join(declarationRoot, file))
		: await readFile(join(declarationRoot, file), "utf8");
	if (file === "cloud.d.ts") text = await exportOnlyBuilt(text);
	const imports = [
		...text.matchAll(/from\s+"([^"]+)"|import\("([^"]+)"\)/g),
	].map((m) => m[1] ?? m[2]);
	const foreign = imports.filter((spec) => spec !== "./types.js");
	if (foreign.length > 0) {
		throw new Error(
			`${file} imports ${foreign.join(", ")}: the public types must stand alone`,
		);
	}
	await writeFile(join(outDir, file), text);
}
await rm(declarations, { recursive: true, force: true });

console.log(
	`built ${outDir}: atm.js, index.js, index.d.ts, types.d.ts, worker.js, worker.d.ts, cloud.js, cloud.d.ts`,
);
