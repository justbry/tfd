/**
 * The site is hidden from search engines while HIDDEN_FROM_SEARCH is true (owner, 2026-12-23): every page says
 * noindex, nofollow in a meta tag and in the X-Robots-Tag header, and robots.txt still lets crawlers in to see it.
 * Run `bun run build` first.
 */
import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { BUILD } from "../scripts/agent-files";
import { HIDDEN_FROM_SEARCH, HIDDEN_ROBOTS } from "../src/lib/config";

const ROBOTS_META = /<meta name="robots" content="([^"]*)"/g;
/** The demo orgs' dashboards are static files, not pages: they carry their own noindex meta. */
const STATIC_DEMOS = "demo/";
const DETACHED_ROBOTS = /^\s*!\s*X-Robots-Tag/im;

const htmlFiles = (dir: string): string[] =>
	readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
		const path = join(dir, entry.name);
		if (entry.isDirectory()) return htmlFiles(path);
		return entry.name.endsWith(".html") ? [path] : [];
	});

/** The header lines of one `_headers` rule, by its path pattern. */
const headersFor = (file: string, pattern: string): string[] => {
	const lines = readFileSync(file, "utf8").split("\n");
	const start = lines.indexOf(pattern);
	expect(start).toBeGreaterThan(-1);
	const rule: string[] = [];
	for (const line of lines.slice(start + 1)) {
		if (!line.startsWith("  ")) break;
		rule.push(line.trim());
	}
	return rule;
};

describe("hidden from search engines", () => {
	test("the owner's decision is in force, and src/app.html says it", () => {
		expect(HIDDEN_FROM_SEARCH).toBe(true);
		const shell = readFileSync(join(BUILD, "..", "src", "app.html"), "utf8");
		expect([...shell.matchAll(ROBOTS_META)].map((match) => match[1])).toEqual([
			HIDDEN_ROBOTS,
		]);
	});

	test("every page carries one robots meta tag: noindex, nofollow", () => {
		const pages = htmlFiles(BUILD).filter(
			(path) => !relative(BUILD, path).startsWith(STATIC_DEMOS),
		);
		expect(pages.length).toBeGreaterThan(20);
		for (const path of pages) {
			const contents = [
				...readFileSync(path, "utf8").matchAll(ROBOTS_META),
			].map((match) => match[1]);
			expect([relative(BUILD, path), contents]).toEqual([
				relative(BUILD, path),
				[HIDDEN_ROBOTS],
			]);
		}
	});

	test("every path gets X-Robots-Tag: noindex, nofollow, in static/_headers and the built one", () => {
		for (const file of [
			join(BUILD, "..", "static", "_headers"),
			join(BUILD, "_headers"),
		]) {
			expect(headersFor(file, "/*")).toContain(
				`X-Robots-Tag: ${HIDDEN_ROBOTS}`,
			);
			// A `! X-Robots-Tag` line in a later rule would take the header off its paths.
			expect(readFileSync(file, "utf8")).not.toMatch(DETACHED_ROBOTS);
		}
	});

	test("robots.txt allows crawling, so crawlers see the noindex, and names no sitemap", () => {
		const robots = readFileSync(join(BUILD, "robots.txt"), "utf8");
		expect(robots).toContain("User-agent: *\nAllow: /\n");
		expect(robots).not.toContain("Disallow");
		expect(robots).not.toContain("Sitemap");
	});
});
