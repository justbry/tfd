import type { Database } from "bun:sqlite";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import {
	lookupKeyOf,
	tierPriceKey,
} from "../../../packages/atm/src/billing/stripe-menu.ts";
import type {
	Interval,
	R2BucketBinding,
} from "../../../packages/atm/src/cloud.ts";
import { type Org, PUBLISHED, SCHOOL_OF } from "../src/billing/plans";
import { splitStatements } from "../src/do-sql";
import type {
	CloudEnv,
	D1Database,
	D1PreparedStatement,
	R2Bucket,
} from "../src/env";

type Stored = {
	bytes: string;
	etag: string;
	uploaded: Date;
	customMetadata?: Record<string, string>;
};

/** An in-memory bucket with R2's list/head/get/put shapes, paging by `limit` and a numeric cursor. */
export const memoryBucket = (
	initial: Record<string, string> = {},
	clock = () => new Date(),
) => {
	const objects = new Map<string, Stored>();
	let version = 0;
	const failingPuts = new Set<string>();
	const write = (
		key: string,
		bytes: string,
		customMetadata?: Record<string, string>,
	) => {
		version += 1;
		objects.set(key, {
			bytes,
			etag: `e${version}`,
			uploaded: clock(),
			customMetadata,
		});
	};
	for (const [key, bytes] of Object.entries(initial)) write(key, bytes);
	let calls = 0;
	let streamedPuts = 0;
	const bucket: R2Bucket = {
		list: async ({ limit = 1000, cursor } = {}) => {
			calls += 1;
			// Like R2, the cursor marks a position in key order (the last key returned), so deletes behind it don't shift
			// the next page.
			const keys = [...objects.keys()]
				.sort()
				.filter((key) => cursor === undefined || key > cursor);
			const page = keys.slice(0, limit);
			const truncated = keys.length > limit;
			return {
				objects: page.map((key) => {
					const stored = objects.get(key) as Stored;
					return {
						key,
						etag: stored.etag,
						size: stored.bytes.length,
						uploaded: stored.uploaded,
					};
				}),
				truncated,
				cursor: truncated ? page.at(-1) : undefined,
			};
		},
		head: async (key) => {
			calls += 1;
			const stored = objects.get(key);
			return stored
				? {
						key,
						etag: stored.etag,
						size: stored.bytes.length,
						uploaded: stored.uploaded,
						customMetadata: stored.customMetadata,
					}
				: null;
		},
		get: async (key, options) => {
			calls += 1;
			const stored = objects.get(key);
			if (!stored) return null;
			const meta = {
				key,
				etag: stored.etag,
				size: stored.bytes.length,
				uploaded: stored.uploaded,
			};
			const wanted = options?.onlyIf?.etagMatches;
			// R2 answers a failed precondition with the object's metadata and no body.
			if (wanted !== undefined && wanted !== stored.etag) return meta;
			return {
				...meta,
				body: new Response(stored.bytes).body as ReadableStream,
			};
		},
		delete: async (key) => {
			calls += 1;
			objects.delete(key);
		},
		put: async (key, body, options) => {
			calls += 1;
			if (!(body instanceof ReadableStream))
				throw new Error("put expects a stream");
			streamedPuts += 1;
			if (failingPuts.has(key)) throw new Error("put refused");
			if (objects.has(key)) throw new Error("locked: overwrite refused");
			write(key, await new Response(body).text(), options?.customMetadata);
		},
	};
	return {
		bucket,
		objects,
		write,
		failingPuts,
		calls: () => calls,
		streamedPuts: () => streamedPuts,
	};
};

/** Just enough of D1 for `schema_meta` reads and upserts. */
export const memoryD1 = (fail = false) => {
	const meta = new Map<string, string>();
	const superseded = new Map<string, string>();
	const db: D1Database = {
		prepare: (query) => {
			let values: unknown[] = [];
			const statement = {
				bind: (...bound: unknown[]) => {
					values = bound;
					return statement;
				},
				first: async <T>() => {
					if (fail) throw new Error("D1 down");
					if (query.startsWith("SELECT first_seen FROM backup_superseded")) {
						const firstSeen = superseded.get(values[0] as string);
						return (
							firstSeen === undefined ? null : { first_seen: firstSeen }
						) as T | null;
					}
					if (query.startsWith("SELECT value FROM schema_meta")) {
						const value = meta.get(values[0] as string);
						return (value === undefined ? null : { value }) as T | null;
					}
					return { one: 1 } as T;
				},
				all: async <T>() => ({ results: [] as T[] }),
				run: async () => {
					if (query.startsWith("INSERT INTO backup_superseded")) {
						superseded.set(values[0] as string, values[1] as string);
						return {};
					}
					if (query.startsWith("DELETE FROM backup_superseded")) {
						superseded.delete(values[0] as string);
						return {};
					}
					meta.set(values[0] as string, values[1] as string);
					return {};
				},
			};
			return statement;
		},
	};
	return { db, meta, superseded };
};

/**
 * D1's prepare/bind/first/all/run shapes over bun:sqlite, so code written for D1 runs here against real SQL. Pair it with
 * `applyD1Migrations` to build the schema from the `migrations/` files themselves.
 */
export const sqliteD1 = (db: Database): D1Database => ({
	prepare: (query) => {
		let values: unknown[] = [];
		const statement: D1PreparedStatement = {
			bind: (...bound) => {
				values = bound;
				return statement;
			},
			first: async <T>() =>
				(db.query(query).get(...(values as never[])) ?? null) as T | null,
			all: async <T>() => ({
				results: db.query(query).all(...(values as never[])) as T[],
			}),
			run: async () => {
				db.query(query).run(...(values as never[]));
				return {};
			},
		};
		return statement;
	},
});

/** Runs every file of `migrations/` in name order, the way `wrangler d1 migrations apply` would. */
export const applyD1Migrations = (db: Database): string[] => {
	const directory = join(import.meta.dir, "..", "migrations");
	const files = readdirSync(directory)
		.filter((file) => file.endsWith(".sql"))
		.sort();
	for (const file of files) {
		const text = readFileSync(join(directory, file), "utf8");
		for (const statement of splitStatements(text)) db.run(statement);
	}
	return files;
};

/** A fresh Ed25519 private key as PKCS8 PEM, as Secrets Store would hand it over. */
export const signingPem = async (): Promise<string> => {
	const pair = (await crypto.subtle.generateKey({ name: "Ed25519" }, true, [
		"sign",
		"verify",
	])) as CryptoKeyPair;
	const der = new Uint8Array(
		await crypto.subtle.exportKey("pkcs8", pair.privateKey),
	);
	const base64 = btoa(String.fromCharCode(...der));
	return `-----BEGIN PRIVATE KEY-----\n${base64}\n-----END PRIVATE KEY-----\n`;
};

const secret = (value: string) => ({ get: async () => value });

export const fakeEnv = (
	overrides: {
		d1Fails?: boolean;
		booksFail?: boolean;
		badSigningKey?: boolean;
	} = {},
	pem = "",
): CloudEnv => {
	const books = memoryBucket().bucket;
	return {
		DB: memoryD1(overrides.d1Fails).db,
		BOOKS: overrides.booksFail
			? {
					...books,
					list: async () => {
						throw new Error("R2 down");
					},
				}
			: books,
		BACKUPS: memoryBucket().bucket,
		ORG: {
			idFromName: (name) => name,
			get: () => ({ fetch: async () => new Response("unused") }),
		},
		NOTE: {
			idFromName: (name) => name,
			get: () => ({ fetch: async () => new Response("unused") }),
		},
		SIGNING_RECEIPT: secret(overrides.badSigningKey ? "not a key" : pem),
		SIGNING_SEAL: secret(pem),
		SIGNING_DIRECTORY: secret(pem),
		ENVIRONMENT: "staging",
		LEDGER_HOST: "staging-ledger.trifold.app",
		API_HOST: "staging-api.trifold.app",
	};
};

/** An in-memory bucket with the binding shape tfd's `R2BindingStore` calls (conditional puts, prefix lists). */
export const memoryR2Binding = () => {
	const objects = new Map<
		string,
		{ bytes: Uint8Array; etag: string; customMetadata?: Record<string, string> }
	>();
	let version = 0;
	const meta = (key: string) => {
		const stored = objects.get(key);
		return stored
			? {
					key,
					size: stored.bytes.length,
					etag: stored.etag,
					customMetadata: stored.customMetadata,
				}
			: null;
	};
	const bucket: R2BucketBinding = {
		get: async (key) => {
			const stored = objects.get(key);
			if (!stored) return null;
			return {
				...(meta(key) as NonNullable<ReturnType<typeof meta>>),
				arrayBuffer: async () => stored.bytes.slice().buffer as ArrayBuffer,
			};
		},
		head: async (key) => meta(key),
		put: async (key, value, options) => {
			const existing = objects.get(key);
			if (options.onlyIf?.etagDoesNotMatch === "*" && existing) return null;
			if (
				options.onlyIf?.etagMatches !== undefined &&
				existing?.etag !== options.onlyIf.etagMatches
			)
				return null;
			version += 1;
			objects.set(key, {
				bytes: new Uint8Array(value),
				etag: `e${version}`,
				customMetadata: options.customMetadata,
			});
			return meta(key);
		},
		delete: async (key) => {
			objects.delete(key);
		},
		list: async ({ prefix = "", limit = 1000, cursor }) => {
			const keys = [...objects.keys()]
				.filter((key) => key.startsWith(prefix))
				.sort()
				.filter((key) => cursor === undefined || key > cursor);
			const page = keys.slice(0, limit);
			return {
				objects: page.map(
					(key) => meta(key) as NonNullable<ReturnType<typeof meta>>,
				),
				delimitedPrefixes: [],
				truncated: keys.length > limit,
				cursor: keys.length > limit ? page.at(-1) : undefined,
			};
		},
	};
	return {
		bucket,
		objects,
		text: (key: string) =>
			new TextDecoder().decode(objects.get(key)?.bytes ?? new Uint8Array()),
	};
};

/**
 * A Durable Object state over bun:sqlite with the `sql.exec`, `transactionSync` and `setAlarm` shapes the DO uses.
 * Like DO SQLite, `exec` runs one statement; `alarms` records each alarm set.
 */
export const durableState = (db: Database) => {
	const alarms: number[] = [];
	return {
		alarms,
		storage: {
			sql: {
				exec: (query: string, ...bindings: unknown[]) => {
					const rows = db.query(query).all(...(bindings as never[])) as Record<
						string,
						unknown
					>[];
					return { toArray: () => rows };
				},
			},
			transactionSync: <T>(work: () => T): T => db.transaction(work)(),
			setAlarm: async (at: number) => {
				alarms.push(at);
			},
		},
		blockConcurrencyWhile: async <T>(work: () => Promise<T>) => work(),
	};
};

/** What a fake Stripe answers for a path (without the query): a body, or a status and body. */
export type StripeRoute = (request: {
	method: string;
	url: URL;
	form: URLSearchParams;
}) => { status?: number; body: Record<string, unknown> } | null;

/**
 * A Stripe API in memory for the Worker's `fetch`: each request goes to the first route that answers, and is recorded
 * (method, path, query or form). No route: a 404 like Stripe's.
 */
export const fakeStripeApi = (...routes: StripeRoute[]) => {
	const calls: { method: string; path: string; params: URLSearchParams }[] = [];
	const fetcher = (async (input: string, init: RequestInit = {}) => {
		const url = new URL(input);
		const method = init.method ?? "GET";
		const form = new URLSearchParams(
			method === "GET" ? url.search : (init.body as URLSearchParams),
		);
		calls.push({ method, path: url.pathname, params: form });
		for (const route of routes) {
			const answer = route({ method, url, form });
			if (answer)
				return Response.json(answer.body, { status: answer.status ?? 200 });
		}
		return Response.json(
			{ error: { type: "invalid_request_error", code: "resource_missing" } },
			{ status: 404 },
		);
	}) as unknown as typeof fetch;
	return { fetcher, calls };
};

/**
 * Stripe's answers for the fee of a paid invoice: one paid invoice payment by payment intent, whose latest charge has a
 * balance transaction with `fee` (null: the transaction is not made yet).
 */
export const feeRoutes =
	(fee: number | null): StripeRoute =>
	({ url }) => {
		if (url.pathname === "/v1/invoice_payments")
			return {
				body: {
					object: "list",
					data: [
						{
							id: "inpay_1",
							object: "invoice_payment",
							livemode: false,
							invoice: url.searchParams.get("invoice"),
							status: "paid",
							payment: { type: "payment_intent", payment_intent: "pi_fee_1" },
						},
					],
				},
			};
		if (url.pathname === "/v1/payment_intents/pi_fee_1")
			return {
				body: {
					id: "pi_fee_1",
					livemode: false,
					latest_charge: {
						id: "ch_fee_1",
						livemode: false,
						balance_transaction:
							fee === null ? null : { id: "txn_fee_1", fee, currency: "usd" },
					},
				},
			};
		return null;
	};

/**
 * The lookup key of a published price, from the menu `src/published-plans.json` holds (its prefix and amount): the key
 * the Worker's checkout and webhook handler use. It differs from `trifoldLookupKey` (the catalog's) until the catalog is
 * published again (`PUBLISHED_IS_STALE` in publish-plans.test.ts).
 */
export const publishedLookupKey = (
	org: Org,
	tierId: string,
	interval: Interval,
): string => {
	const schoolId = SCHOOL_OF[org];
	const menu = PUBLISHED.schools[schoolId]?.menu;
	const price = menu?.tiers
		.find((tier) => tier.id === tierId)
		?.prices.find((entry) => entry.interval === interval);
	if (!(menu && price))
		throw new Error(`no published ${interval} price for ${schoolId} ${tierId}`);
	return lookupKeyOf(
		schoolId,
		tierPriceKey(tierId, interval),
		price.amount,
		menu.currency,
		menu.lookupKeyPrefix,
	);
};
