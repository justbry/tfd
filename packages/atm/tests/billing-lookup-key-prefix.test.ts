/**
 * `menu.lookupKeyPrefix`: a menu may publish its lookup keys under its own prefix (Trifold Books: `tf_books_<org>`).
 * Without one, every key, idempotency key and piece of metadata is what tfd 0.12.1 made, so a school already published
 * (B4 Uni's) sees no change.
 */

import { describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import vibes from "../fixtures/billing/menu/vibes-menu.json";
import { validateMenu } from "../src/billing/menu.js";
import {
	checkoutParams,
	lookupKeyOf,
	menuLineItems,
	menuToStripe,
	oneTimeCheckoutParams,
	RESERVED_LOOKUP_KEY_PREFIXES,
} from "../src/billing/stripe-menu.js";
import type { BillingPolicy, Menu } from "../src/billing/types.js";

const SCHOOL = "0c1d2e3f-aaaa-bbbb-cccc-111122223333";
const MENU = vibes as Menu;
const PREFIX = "tf_books_std";
const PREFIXED: Menu = { ...MENU, lookupKeyPrefix: PREFIX };
const POLICY: BillingPolicy = {
	v: 1,
	upgradeGrant: "prorated",
	removeOnFullRefund: true,
	removeOnLostDispute: true,
	giftSessionMonths: 6,
	giftDollarMinimum: 2500,
	giftDollarMonths: 12,
	memberCode: { code: "MEMBER15", percentOff: 15 },
	deductionOrder: "expiry",
	lowCreditThreshold: 2,
	cancelCutoffHours: 24,
	noShow: "spend",
	lateCancel: "spend",
	revenueShare: null,
};
const checkout = (menu: Menu) =>
	checkoutParams({
		schoolId: SCHOOL,
		menu,
		tierId: "sparkle",
		interval: "year",
		addonIds: ["workshop-seat"],
		familyId: "fam_1",
		menuVersion: 1,
		returnUrls: { success: "https://x/ok", cancel: "https://x/no" },
		policy: POLICY,
	});
const publish = (menu: Menu, previous: Menu | null = null) =>
	menuToStripe({ schoolId: SCHOOL, menu, previous, policy: POLICY });
const publishedKeys = (menu: Menu) =>
	publish(menu).flatMap((op) =>
		op.op === "price.create" ? [op.lookupKey] : [],
	);
const sha = (value: unknown) =>
	createHash("sha256").update(JSON.stringify(value)).digest("hex");

/**
 * sha256 of `menuToStripe` for the vibes menu with a member code and no prefix, idempotency keys included, as tfd 0.12.1
 * (origin/dev before `lookupKeyPrefix`) made it.
 */
const DEFAULT_PUBLISH_SHA =
	"dee41004a4e9eaade5c848b4754632273000099359f619691536c7a0e2478242";

describe("without lookupKeyPrefix, tfd makes the keys it always made", () => {
	test("menuToStripe's steps are byte for byte those of tfd 0.12.1", () => {
		const ops = publish(MENU);
		expect(sha(ops)).toBe(DEFAULT_PUBLISH_SHA);
		for (const op of ops)
			if (op.op === "price.create") {
				expect(op.lookupKey.startsWith("b4u_0c1d2e3f_")).toBe(true);
				expect(
					Object.keys(op.metadata).every((name) => name.startsWith("b4u_")),
				).toBe(true);
			}
	});

	test("lookupKeyOf, checkout and line items use the b4u_ school head", () => {
		expect(lookupKeyOf(SCHOOL, "t:sparkle:month", 13000, "usd")).toBe(
			"b4u_0c1d2e3f_t_sparkle_month_13000_usd",
		);
		const made = checkout(MENU);
		expect(made.ok && made.params.line_items).toEqual([
			{ lookupKey: "b4u_0c1d2e3f_t_sparkle_year_144000_usd", quantity: 1 },
			{ lookupKey: "b4u_0c1d2e3f_a_workshop-seat_once_2500_usd", quantity: 1 },
		]);
		expect(
			[...menuLineItems(SCHOOL, MENU).keys()].every((key) =>
				key.startsWith("b4u_0c1d2e3f_"),
			),
		).toBe(true);
	});
});

describe("with lookupKeyPrefix", () => {
	test("validateMenu accepts it", () => {
		expect(validateMenu(PREFIXED).ok).toBe(true);
	});

	test("every lookup key starts with the prefix; metadata and coupon ids keep their b4u_ names", () => {
		const ops = publish(PREFIXED);
		const prices = ops.filter((op) => op.op === "price.create");
		expect(prices.length).toBeGreaterThan(0);
		for (const op of prices) {
			expect(op.lookupKey.startsWith(`${PREFIX}_`)).toBe(true);
			expect(op.metadata.b4u_school).toBe(SCHOOL);
		}
		expect(lookupKeyOf(SCHOOL, "t:starter:month", 2900, "usd", PREFIX)).toBe(
			"tf_books_std_t_starter_month_2900_usd",
		);
		const coupon = ops.find((op) => op.op === "coupon.ensure");
		expect(
			coupon && "id" in coupon && coupon.id.startsWith("b4u_0c1d2e3f_"),
		).toBe(true);
	});

	test("checkout, one-time checkout and line items use the keys menuToStripe publishes", () => {
		const published = new Set(publishedKeys(PREFIXED));
		const made = checkout(PREFIXED);
		expect(made.ok).toBe(true);
		for (const line of made.ok ? made.params.line_items : [])
			expect(published.has(line.lookupKey)).toBe(true);
		const once = oneTimeCheckoutParams({
			schoolId: SCHOOL,
			menu: PREFIXED,
			addonIds: ["workshop-seat"],
			familyId: "fam_1",
			menuVersion: 1,
			returnUrls: { success: "https://x/ok", cancel: "https://x/no" },
		});
		expect(once.ok).toBe(true);
		for (const line of once.ok ? once.params.line_items : [])
			expect(published.has(line.lookupKey)).toBe(true);
		const items = [...menuLineItems(SCHOOL, PREFIXED).keys()];
		for (const key of published) expect(items).toContain(key);
	});

	test("moving a published menu to a prefix creates the new prices and archives the old, products untouched", () => {
		const ops = publish(PREFIXED, MENU);
		const creates = ops.filter((op) => op.op === "price.create");
		const archives = ops.filter((op) => op.op === "price.archive");
		expect(creates.map((op) => op.lookupKey).sort()).toEqual(
			publishedKeys(PREFIXED).sort(),
		);
		expect(archives.map((op) => op.lookupKey).sort()).toEqual(
			publishedKeys(MENU).sort(),
		);
		expect(ops.some((op) => op.op.startsWith("product."))).toBe(false);
		expect(
			ops.some(
				(op) => op.op.startsWith("coupon") || op.op.startsWith("promotion"),
			),
		).toBe(false);
		expect(publish(PREFIXED, PREFIXED)).toEqual([]);
	});

	test("tf_space is reserved, and a prefix the schema refuses is refused", () => {
		expect(RESERVED_LOOKUP_KEY_PREFIXES).toEqual(["tf_space"]);
		for (const prefix of ["tf_space", "tf_space_std"]) {
			const result = validateMenu({ ...MENU, lookupKeyPrefix: prefix });
			expect(result.ok).toBe(false);
			expect(!result.ok && result.problems).toContain("lookupKeyPrefix");
			expect(() =>
				lookupKeyOf(SCHOOL, "t:a:month", 100, "usd", prefix),
			).toThrow(/reserved/);
		}
		for (const prefix of ["Upper", "has space", "", "_lead", "x".repeat(41)]) {
			expect(validateMenu({ ...MENU, lookupKeyPrefix: prefix }).ok).toBe(false);
			expect(() =>
				lookupKeyOf(SCHOOL, "t:a:month", 100, "usd", prefix),
			).toThrow();
		}
	});
});
