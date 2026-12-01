/**
 * What a credits Durable Object does with `tfd/cloud`: the subpath is resolved through the package's `exports` (as a
 * consumer's bundler does), then a hold and a confirm run over `durableSqlDatabase` on a fake `ctx.storage`, each in one
 * `transactionSync`: read the rows and revision, run the command, write the row changes under the revision, append the
 * events. SQLite is `bun:sqlite`.
 */
import { Database } from "bun:sqlite";
import { describe, expect, test } from "bun:test";
import { DEFAULT_POLICY } from "../src/billing/policy.js";
import {
	DAY,
	HOLDER,
	member,
	menu,
	PAID_AT,
	SCHOOL,
} from "./billing-bookable-world.js";

type Cloud = typeof import("../src/cloud.js");

const cloudUrl = import.meta.resolve("tfd/cloud");
const cloud = (await import(cloudUrl)) as Cloud;

const NOW = PAID_AT + DAY;
const STARTS = PAID_AT + 20 * DAY;
const EXPIRES = STARTS + DAY;
const SUBJECT_KEY = `${SCHOOL}|live|${HOLDER}`;

/** The part of `ctx.storage` the adapter uses, over bun:sqlite: `exec` runs one statement, `transactionSync` is a transaction. */
const fakeStorage = (raw: Database) => ({
	sql: {
		exec: (query: string, ...bindings: unknown[]) => {
			const rows = raw.query(query).all(...(bindings as never[])) as Record<
				string,
				unknown
			>[];
			return { toArray: () => rows };
		},
	},
	transactionSync: <T>(work: () => T): T => raw.transaction(work)(),
});

const seededObject = () => {
	const raw = new Database(":memory:");
	const db = cloud.durableSqlDatabase(fakeStorage(raw));
	db.exec(cloud.HANDLER_DDL);
	const seeded = member();
	db.transaction(() =>
		cloud.writeSubjectRows(db, {
			subjectKey: SUBJECT_KEY,
			expectedRevision: 0,
			nextRevision: seeded.revision,
			upserts: [...seeded.rows],
			deletes: [],
		}),
	);
	return { raw, db, catalog: seeded.ctx(NOW).catalog };
};

type Object_ = ReturnType<typeof seededObject>;

/** One command, as a credits Durable Object runs it: the whole read-compute-write in one transaction. */
const runBooking = (
	object: Object_,
	command: "hold" | "confirm",
	now: number,
) =>
	object.db.transaction(() => {
		const { rows, revision } = cloud.loadSubjectRows(object.db, SUBJECT_KEY);
		const context = {
			menu,
			menuVersion: 1,
			policy: DEFAULT_POLICY,
			policyVersion: 1,
			rows,
			revision,
			catalog: object.catalog,
			now,
			bookingId: "b1",
		};
		const result =
			command === "hold"
				? cloud.holdBooking({
						...context,
						featureId: "visit",
						credits: 1,
						startsAt: STARTS,
						expiresAt: EXPIRES,
					})
				: cloud.confirmBooking(context);
		if (!result.ok) throw new Error(`refused: ${result.reason}`);
		if (result.rowChanges) cloud.writeSubjectRows(object.db, result.rowChanges);
		cloud.appendToOutbox(object.db, result.events, "live");
		return result;
	});

const outboxTypes = (object: Object_): string[] =>
	object.db
		.all<{ body: string }>("SELECT body FROM ledger_outbox ORDER BY id")
		.map((row) => (JSON.parse(row.body) as { event_type: string }).event_type)
		.sort();

describe("tfd/cloud in a Durable Object", () => {
	test("resolves to the package's cloud entry", () => {
		expect(cloudUrl.endsWith("/src/cloud.ts")).toBe(true);
		expect(typeof cloud.durableSqlDatabase).toBe("function");
	});

	test("holds, then confirms, over durableSqlDatabase", () => {
		const object = seededObject();
		const before = cloud.loadSubjectRows(object.db, SUBJECT_KEY).revision;

		const held = runBooking(object, "hold", NOW);
		expect(held.booking.state).toBe("held");
		const afterHold = cloud.loadSubjectRows(object.db, SUBJECT_KEY);
		expect(afterHold.revision).toBe(before + 1);
		expect(cloud.grantsFromRows(afterHold.rows).bookings?.b1?.state).toBe(
			"held",
		);
		expect(outboxTypes(object)).toEqual(["credit.held"]);

		const spent = runBooking(object, "confirm", NOW + 1);
		expect(spent.booking.state).toBe("spent");
		const afterConfirm = cloud.loadSubjectRows(object.db, SUBJECT_KEY);
		expect(afterConfirm.revision).toBe(before + 2);
		expect(outboxTypes(object)).toEqual(["credit.held", "credit.spent"]);
	});

	test("a replayed hold writes nothing", () => {
		const object = seededObject();
		runBooking(object, "hold", NOW);
		const revision = cloud.loadSubjectRows(object.db, SUBJECT_KEY).revision;
		expect(runBooking(object, "hold", NOW).rowChanges).toBeNull();
		expect(cloud.loadSubjectRows(object.db, SUBJECT_KEY).revision).toBe(
			revision,
		);
		expect(outboxTypes(object)).toEqual(["credit.held"]);
	});

	test("a write computed from stale rows is StaleRevision, and its transaction leaves nothing behind", () => {
		const object = seededObject();
		const { rows, revision } = cloud.loadSubjectRows(object.db, SUBJECT_KEY);
		const stale = cloud.holdBooking({
			menu,
			menuVersion: 1,
			policy: DEFAULT_POLICY,
			policyVersion: 1,
			rows,
			revision,
			catalog: object.catalog,
			now: NOW,
			bookingId: "stale",
			featureId: "visit",
			credits: 1,
			startsAt: STARTS,
			expiresAt: EXPIRES,
		});
		if (!stale.ok || !stale.rowChanges) throw new Error("no hold to write");
		const { rowChanges } = stale;
		runBooking(object, "hold", NOW);

		expect(() =>
			object.db.transaction(() => {
				cloud.writeSubjectRows(object.db, rowChanges);
				cloud.appendToOutbox(object.db, stale.events, "live");
			}),
		).toThrow(cloud.StaleRevision);
		expect(outboxTypes(object)).toEqual(["credit.held"]);
		expect(
			cloud.grantsFromRows(cloud.loadSubjectRows(object.db, SUBJECT_KEY).rows)
				.bookings?.stale,
		).toBeUndefined();
	});
});
