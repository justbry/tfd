/**
 * A partial confirm: hold N credits, confirm M of them, give back N-M, in one `confirmBooking` call. The spent units are the
 * oldest the lock took; the rest go back as a release gives them back (to the rows they came from, less what lapsed or
 * was refunded while held).
 */
import { describe, expect, test } from "bun:test";
import {
	confirmBooking,
	holdBooking,
	releaseBooking,
} from "../src/billing/bookable.js";
import { handleStripeEvent } from "../src/billing/handle.js";
import { DEFAULT_POLICY } from "../src/billing/policy.js";
import { applyRowChanges, grantsFromRows } from "../src/billing/rows.js";
import type { BillingInvoice, BookingResult } from "../src/billing/types.js";
import { deterministicUlid } from "../src/ledger/ids.js";
import { replayEvents } from "../src/ledger/replay.js";
import { validateEvent } from "../src/ledger/validate.js";
import type { AtmEvent } from "../src/types.js";
import {
	catalogRows,
	DAY,
	HOLDER,
	HOUR,
	load,
	member,
	menu,
	PAID_AT,
	typesOf,
	yearlyWithPack,
} from "./billing-bookable-world.js";
import { chargeRefunded } from "./stripe-events.js";

const NOW = PAID_AT + DAY;
const STARTS = PAID_AT + 20 * DAY;
const EXPIRES = STARTS + DAY;
const TIER = "ce_tier_visit_month";
const PACK = "ce_once_in_p_pack_visit";
const YEAR_TIER = "ce_tier_visit_year";
const YEAR_PACK = "ce_once_in_y_pack_visit";

type Member = ReturnType<typeof member>;

const hold = (m: Member, credits: number, expiresAt = EXPIRES) =>
	m.apply(
		holdBooking({
			...m.ctx(NOW),
			bookingId: "b1",
			featureId: "visit",
			credits,
			startsAt: Math.min(STARTS, expiresAt),
			expiresAt,
		}),
	);

const confirm = (m: Member, now: number, credits?: number) =>
	m.apply(
		confirmBooking({
			...m.ctx(now),
			bookingId: "b1",
			...(credits === undefined ? {} : { credits }),
		}),
	);

const ok = <T extends BookingResult>(result: T): Extract<T, { ok: true }> => {
	if (!result.ok) throw new Error(`refused: ${result.reason}`);
	return result as Extract<T, { ok: true }>;
};

/** The sum of a feature's postings to one account. */
const posted = (events: readonly AtmEvent[], account: string) =>
	events
		.flatMap((event) => event.postings)
		.filter((posting) => posting.account === account)
		.reduce((sum, posting) => sum + Number(posting.amount), 0);

const AVAIL = `credits:avail:${HOLDER}:visit`;
const HELD = `credits:held:${HOLDER}:visit`;

/** The amount an event moved out of `credits:held`. */
const takenFromHeld = (events: readonly AtmEvent[], type: string) =>
	-posted(
		events.filter((event) => event.event_type === type),
		HELD,
	);

describe("partial confirm", () => {
	test("spends M of the hold on one lot and gives the rest back to it", () => {
		const m = member();
		ok(hold(m, 2));
		expect(m.rowBalances()[TIER]).toBe(0);
		const result = ok(confirm(m, STARTS + HOUR, 1));
		expect(m.rowBalances()[TIER]).toBe(1);
		expect(m.balance(STARTS + HOUR)).toEqual({ avail: 1, held: 0 });
		expect(m.engine.openLocks).toEqual([]);
		expect(result.booking).toMatchObject({
			state: "spent",
			settledBy: "confirm",
			settledCredits: 1,
		});
		expect(result.booking.lock).toBeUndefined();
		expect(grantsFromRows(m.rows).bookings?.b1).toEqual(result.booking);
	});

	test("books credit.spent for M and credit.released for N-M, and the postings balance", () => {
		const m = member();
		const held = ok(hold(m, 2));
		const { events } = ok(confirm(m, STARTS + HOUR, 1));
		expect(typesOf(events).sort()).toEqual(["credit.released", "credit.spent"]);
		expect(takenFromHeld(events, "credit.spent")).toBe(1);
		expect(takenFromHeld(events, "credit.released")).toBe(1);
		for (const event of events) {
			expect(validateEvent(event)).toEqual({ ok: true, errors: [] });
			expect(
				event.postings.reduce(
					(sum, posting) => sum + Number(posting.amount),
					0,
				),
			).toBe(0);
		}
		// held 2, spent 1, released 1: nothing is left in `credits:held`
		expect(posted([...held.events, ...events], HELD)).toBe(0);
		// the available balance is down by what was spent
		expect(2 + posted([...held.events, ...events], AVAIL)).toBe(
			m.balance(STARTS + HOUR).avail,
		);
		const replayed = replayEvents({
			events: [...held.events, ...events],
			catalog: catalogRows,
			snapshot: {
				states: { [HOLDER]: member().engine as never },
				holds: {},
				lastEventId: null,
			},
		});
		expect(replayed.applied).toBe(held.events.length + events.length);
		expect(replayed.balances.find((b) => b.feature === "visit")?.avail).toBe(1);
	});

	test("across two lots with different expiry: the oldest are spent, the rest go back to the rows they came from", () => {
		// the tier row resets sooner than the pack lapses, so a hold of 3 takes the tier's 2 and 1 of the pack
		const start = () => member({ invoices: ["inv-create-s2-pack"] });
		const m = start();
		ok(hold(m, 3));
		expect(m.rowBalances()).toEqual({ [TIER]: 0, [PACK]: 1 });
		ok(confirm(m, STARTS + HOUR, 1));
		expect(m.rowBalances()).toEqual({ [TIER]: 1, [PACK]: 2 });

		const two = start();
		ok(hold(two, 3));
		ok(confirm(two, STARTS + HOUR, 2));
		expect(two.rowBalances()).toEqual({ [TIER]: 0, [PACK]: 2 });
		expect(two.balance(STARTS + HOUR)).toEqual({ avail: 2, held: 0 });

		// the lot that lapses first is drawn first: 2 from the pack, 1 from the yearly row
		const yearly = member({ invoices: [yearlyWithPack()] });
		ok(hold(yearly, 3));
		expect(yearly.rowBalances()).toEqual({ [YEAR_TIER]: 23, [YEAR_PACK]: 0 });
		ok(confirm(yearly, STARTS + HOUR, 1));
		expect(yearly.rowBalances()).toEqual({ [YEAR_TIER]: 24, [YEAR_PACK]: 1 });
	});

	test("M equal to the hold is a plain confirm", () => {
		const plain = member();
		ok(hold(plain, 2));
		const whole = ok(confirm(plain, STARTS + HOUR));
		const explicit = member();
		ok(hold(explicit, 2));
		const same = ok(confirm(explicit, STARTS + HOUR, 2));
		expect(same.rowChanges).toEqual(whole.rowChanges);
		expect(same.events).toEqual(whole.events);
		expect(same.booking).toEqual(whole.booking);
		expect(same.booking).not.toHaveProperty("settledCredits");
	});

	test("a plain confirm writes the record as before (no settledCredits key)", () => {
		const m = member();
		ok(hold(m, 2));
		expect(ok(confirm(m, STARTS)).booking).not.toHaveProperty("settledCredits");
	});

	test("M of 1 on a hold of 1 spends it whole", () => {
		const m = member();
		ok(hold(m, 1));
		const result = ok(confirm(m, STARTS, 1));
		expect(typesOf(result.events)).toEqual(["credit.spent"]);
		expect(m.balance(STARTS)).toEqual({ avail: 1, held: 0 });
	});

	test("the same M again is a replay; another M is booking_conflict; the opposite is already_settled", () => {
		const m = member();
		ok(hold(m, 2));
		ok(confirm(m, STARTS, 1));
		const rows = JSON.stringify(m.rows);
		const again = ok(confirm(m, STARTS + HOUR, 1));
		expect(again).toMatchObject({ rowChanges: null, events: [] });
		expect(again.booking).toMatchObject({ state: "spent", settledCredits: 1 });
		for (const credits of [2, undefined, 3])
			expect(confirm(m, STARTS + HOUR, credits)).toMatchObject({
				ok: false,
				reason: "booking_conflict",
			});
		expect(
			m.apply(releaseBooking({ ...m.ctx(STARTS + HOUR), bookingId: "b1" })),
		).toMatchObject({ ok: false, reason: "already_settled" });
		expect(JSON.stringify(m.rows)).toBe(rows);
	});

	test("a whole confirm replayed with a smaller M is booking_conflict", () => {
		const m = member();
		ok(hold(m, 2));
		ok(confirm(m, STARTS));
		expect(ok(confirm(m, STARTS + HOUR, 2)).rowChanges).toBeNull();
		expect(confirm(m, STARTS + HOUR, 1)).toMatchObject({
			ok: false,
			reason: "booking_conflict",
		});
	});

	test("a confirm of a released booking is already_settled, whatever M", () => {
		const m = member();
		ok(hold(m, 2));
		ok(m.apply(releaseBooking({ ...m.ctx(NOW + HOUR), bookingId: "b1" })));
		expect(confirm(m, NOW + 2 * HOUR, 1)).toMatchObject({
			ok: false,
			reason: "already_settled",
		});
	});

	test("refuses M above the hold, and M that is not a whole number of 1 or more", () => {
		const m = member();
		ok(hold(m, 2));
		const rows = JSON.stringify(m.rows);
		for (const credits of [3, 0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY])
			expect(confirm(m, STARTS, credits)).toMatchObject({
				ok: false,
				reason: "bad_input",
			});
		expect(JSON.stringify(m.rows)).toBe(rows);
		expect(m.engine.openLocks).toHaveLength(1);
		// still held: a valid confirm works after the refusals
		expect(ok(confirm(m, STARTS, 1)).booking.state).toBe("spent");
	});

	test("an expired hold with a confirm expiry can be partly confirmed; a release expiry cannot", () => {
		const m = member();
		ok(hold(m, 2));
		const late = EXPIRES + HOUR;
		ok(confirm(m, late, 1));
		expect(m.balance(late)).toEqual({ avail: 1, held: 0 });

		const releases = member({
			policy: { ...DEFAULT_POLICY, noShow: "release" },
		});
		ok(hold(releases, 2));
		expect(confirm(releases, late, 1)).toMatchObject({
			ok: false,
			reason: "hold_expired",
		});
	});

	test("a lot that lapsed while held: its units in the returned part expire, the rest come back", () => {
		const m = member({ invoices: [yearlyWithPack()] });
		const lapseAfter = PAID_AT + 120 * DAY;
		const held = ok(hold(m, 3, lapseAfter + DAY));
		const packRow = m.engine.customerEntitlements.find(
			(row) => row.id === YEAR_PACK,
		) as { expires_at: number };
		const at = packRow.expires_at + 2 * DAY;
		const start = member({ invoices: [yearlyWithPack()] }).balance(NOW).avail;
		// pack 2 then yearly 1: spend the first, the other pack unit (lapsed) expires, the yearly unit goes back
		const result = ok(confirm(m, at, 1));
		expect(m.rowBalances()).toEqual({ [YEAR_TIER]: 24, [YEAR_PACK]: 0 });
		expect(typesOf(result.events).sort()).toEqual([
			"credit.expired",
			"credit.released",
			"credit.spent",
		]);
		expect(takenFromHeld(result.events, "credit.spent")).toBe(1);
		expect(takenFromHeld(result.events, "credit.released")).toBe(2);
		expect(posted(result.events, AVAIL)).toBe(1);
		expect(start + posted([...held.events, ...result.events], AVAIL)).toBe(
			m.balance(at).avail,
		);
		expect(result.events.every((e) => validateEvent(e).ok)).toBe(true);
	});
});

const refundInFull = (
	booked: Member,
	at: number,
	{ invoiceId, amountPaid }: { invoiceId: string; amountPaid: number } = {
		invoiceId: "in_p",
		amountPaid: load<{ amountPaid: number }>("inv-create-s2-pack").amountPaid,
	},
) => {
	const event = chargeRefunded({
		eventId: `evt_re_${invoiceId}`,
		chargeId: `ch_${invoiceId}`,
		invoiceId,
		amount: amountPaid,
		chargeAmount: amountPaid,
		at,
	});
	const result = handleStripeEvent({
		event,
		eventId: deterministicUlid({ timeMs: at, revision: 0, seed: event.id }),
		menu,
		menuVersion: 1,
		policy: DEFAULT_POLICY,
		policyVersion: 1,
		rows: booked.rows,
		revision: booked.revision,
		catalog: catalogRows,
		now: at,
		priceIds: {},
		invoiceIds: { [`pi_${invoiceId}`]: invoiceId },
	});
	if (result.refused) throw new Error(result.refused.message);
	if (!result.rowChanges) throw new Error("the refund changed nothing");
	const written = applyRowChanges({
		rows: booked.rows,
		revision: booked.revision,
		changes: result.rowChanges,
	});
	booked.events.push(...result.events);
	return written;
};

const engineTotal = (rows: Member["rows"]) =>
	rows
		.filter((row) => row.table === "customerEntitlements")
		.reduce((sum, row) => sum + (row.data as { balance: number }).balance, 0);

describe("partial confirm and a refund of the invoice behind the credits", () => {
	test("a refund while held, then a partial confirm: the spent units clear what was owed, the returned ones are taken back", () => {
		const m = member({ invoices: ["inv-create-s2-pack"] });
		ok(hold(m, 3));
		const written = refundInFull(m, NOW + 1000);
		// tier 2 and pack 1 are held and owed
		expect(grantsFromRows(written.rows).invoices.in_p?.owed).toEqual({
			[TIER]: 2,
			[PACK]: 1,
		});
		const result = confirmBooking({
			...m.ctx(NOW + 2000, written),
			bookingId: "b1",
			credits: 1,
		});
		if (!result.ok) throw new Error(result.reason);
		const after = applyRowChanges({
			...written,
			changes: result.rowChanges as never,
		});
		// every credit came from the refunded invoice: nothing comes back, 1 was used, 2 are taken back
		expect(engineTotal(after.rows)).toBe(0);
		expect(grantsFromRows(after.rows).invoices.in_p?.owed).toBeUndefined();
		expect(result.booking).toMatchObject({ state: "spent", settledCredits: 1 });
		expect(takenFromHeld(result.events, "credit.spent")).toBe(1);
		const adjusted = result.events.filter(
			(event) => event.event_type === "credit.adjusted",
		);
		expect(adjusted).toHaveLength(1);
		expect(adjusted[0]?.postings.map((p) => [p.account, p.amount])).toEqual([
			[AVAIL, "-2"],
			["credits:adjust", "2"],
		]);
		for (const event of result.events)
			expect(validateEvent(event)).toEqual({ ok: true, errors: [] });
	});

	test("a refund after a partial confirm takes back only what is still owned", () => {
		const m = member({ invoices: ["inv-create-s2-pack"] });
		ok(hold(m, 3));
		ok(confirm(m, STARTS, 1));
		// 1 spent; tier 1 and pack 2 were given back
		expect(m.rowBalances()).toEqual({ [TIER]: 1, [PACK]: 2 });
		const written = refundInFull(m, STARTS + HOUR);
		expect(engineTotal(written.rows)).toBe(0);
		// nothing was held at the refund: no owed, as for any refund with nothing held
		expect(grantsFromRows(written.rows).invoices.in_p).not.toHaveProperty(
			"owed",
		);
	});
});

test("a refund of the invoice behind the spent head: its owed units are cleared by the spend, the tail returns the other lot", () => {
	// the tier's 2 credits come from `in_1`, the pack's 2 from `in_k`; a hold of 3 takes the tier's 2 and 1 of the pack
	const pack = load<BillingInvoice>("inv-create-s2-pack");
	const packOnly: BillingInvoice = {
		...pack,
		id: "in_k",
		lines: pack.lines.slice(1),
		amountPaid: 18000,
	};
	const tier = load<BillingInvoice>("inv-create-s2");
	const m = member({ invoices: [tier, packOnly] });
	const packRow = "ce_once_in_k_pack_visit";
	ok(hold(m, 3));
	const written = refundInFull(m, NOW + 1000, {
		invoiceId: tier.id,
		amountPaid: tier.amountPaid,
	});
	expect(grantsFromRows(written.rows).invoices.in_1?.owed).toEqual({
		[TIER]: 2,
	});
	const result = confirmBooking({
		...m.ctx(NOW + 2000, written),
		bookingId: "b1",
		credits: 1,
	});
	if (!result.ok) throw new Error(result.reason);
	const after = applyRowChanges({
		...written,
		changes: result.rowChanges as never,
	});
	const rows = Object.fromEntries(
		after.rows
			.filter((row) => row.table === "customerEntitlements")
			.map((row) => {
				const data = row.data as { id: string; balance: number };
				return [data.id, data.balance];
			}),
	);
	// 1 tier credit spent, 1 taken back (refunded), the pack's held credit back in the pack: the pack is whole again
	expect(rows).toEqual({ [TIER]: 0, [packRow]: 2 });
	expect(grantsFromRows(after.rows).invoices.in_1?.owed).toBeUndefined();
	expect(takenFromHeld(result.events, "credit.spent")).toBe(1);
	expect(takenFromHeld(result.events, "credit.released")).toBe(2);
	const adjusted = result.events.filter(
		(event) => event.event_type === "credit.adjusted",
	);
	expect(adjusted.map((event) => posted([event], AVAIL))).toEqual([-1]);
});
