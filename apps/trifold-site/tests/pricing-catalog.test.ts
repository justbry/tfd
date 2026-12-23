/**
 * The pricing page against Trifold's tfd catalog (catalog/trifold): the catalog passes tfd's own checks and publishes to
 * the lookup keys checkout will use, and what `bun run build` rendered (the page and pricing.md) shows the catalog's
 * prices and limits. Run `bun run build` first.
 */
import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import {
	checkTrifoldCatalog,
	trifoldLookupKey,
} from "../../../catalog/trifold/check.ts";
import {
	TRIFOLD_ANNUAL_MONTHS,
	TRIFOLD_MENUS,
	TRIFOLD_ORGS,
	TRIFOLD_PLANS,
	TRIFOLD_SCHOOL_IDS,
} from "../../../catalog/trifold/index.ts";
import { menuToStripe, validateMenu } from "../../../packages/atm/src/index.ts";
import { BUILD } from "../scripts/agent-files";
import {
	COLUMNS,
	EVENTS_PER_FAMILY,
	MATRIX,
	PLANS,
} from "../src/lib/pricing/data";

const paid = TRIFOLD_PLANS.filter((plan) => plan.monthly.std > 0);
const count = (value: number) => value.toLocaleString("en-US");
const dollars = (amount: number) =>
	`$${Math.round(amount).toLocaleString("en-US")}`;
/** A family-count blurb ("About 700 families") may round the events-per-family estimate by this much. */
const FAMILY_ROUNDING = 0.1;

describe("the catalog, checked by tfd", () => {
	test("both menus, the policy and Free pass tfd's checks", () => {
		const { menus, policy } = checkTrifoldCatalog();
		expect(policy.memberCode).toBeNull();
		for (const org of TRIFOLD_ORGS) {
			expect(validateMenu(TRIFOLD_MENUS[org])).toEqual({
				ok: true,
				menu: menus[org],
			});
		}
	});

	test("the non-profit menu differs from the standard one only in its prices and lookup-key prefix", () => {
		const withoutPrices = (org: (typeof TRIFOLD_ORGS)[number]) =>
			JSON.stringify({
				...TRIFOLD_MENUS[org],
				lookupKeyPrefix: undefined,
				tiers: TRIFOLD_MENUS[org].tiers.map((tier) => ({
					...tier,
					prices: [],
				})),
			});
		expect(withoutPrices("np")).toBe(withoutPrices("std"));
	});

	test("the non-profit menu is monthly only: the annual and non-profit discounts don't stack", () => {
		const intervals = (org: (typeof TRIFOLD_ORGS)[number]) =>
			TRIFOLD_MENUS[org].tiers.map((tier) =>
				tier.prices.map((price) => price.interval),
			);
		for (const tierIntervals of intervals("std"))
			expect(tierIntervals).toEqual(["month", "year"]);
		for (const tierIntervals of intervals("np"))
			expect(tierIntervals).toEqual(["month"]);
	});

	test("each menu publishes one price per sold plan and interval, at trifoldLookupKey", () => {
		const { menus, policy } = checkTrifoldCatalog();
		const intervalsOf = {
			std: ["month", "year"],
			np: ["month"],
		} as const;
		for (const org of TRIFOLD_ORGS) {
			const ops = menuToStripe({
				schoolId: TRIFOLD_SCHOOL_IDS[org],
				menu: menus[org],
				previous: null,
				policy,
			});
			const published = ops
				.flatMap((op) => (op.op === "price.create" ? [op.lookupKey] : []))
				.sort();
			const expected = paid
				.filter((plan) => plan.sold)
				.flatMap((plan) =>
					intervalsOf[org].map((interval) =>
						trifoldLookupKey(org, plan.id, interval),
					),
				)
				.sort();
			expect(published).toEqual(expected);
			expect(ops.some((op) => op.op.startsWith("coupon"))).toBe(false);
			for (const key of published)
				expect(key.startsWith(`tf_books_${org}_t_`)).toBe(true);
		}
		expect(trifoldLookupKey("std", "starter", "month")).toBe(
			"tf_books_std_t_starter_month_2900_usd",
		);
		expect(trifoldLookupKey("np", "audited", "month")).toBe(
			"tf_books_np_t_audited_month_7900_usd",
		);
	});

	test("standard yearly prices charge the same number of months for every plan", () => {
		for (const plan of paid)
			expect(Math.round(plan.yearly * 100)).toBe(
				Math.round(plan.monthly.std * 100) * TRIFOLD_ANNUAL_MONTHS,
			);
	});
});

describe("the pricing data", () => {
	test("lists the catalog's plans, in its order, with its prices and limits", () => {
		expect(
			PLANS.map(({ id, name, price, events, credits }) => ({
				id,
				name,
				price,
				events,
				credits,
			})),
		).toEqual(
			TRIFOLD_PLANS.map(({ id, name, monthly, events, credits }) => ({
				id,
				name,
				price: monthly,
				events,
				credits,
			})),
		);
	});

	test("each plan's family count follows its event limit", () => {
		for (const plan of PLANS) {
			const families = Number(plan.families.replace(/\D/g, ""));
			const estimate = plan.events / EVENTS_PER_FAMILY;
			expect(Math.abs(families - estimate) / estimate).toBeLessThan(
				FAMILY_ROUNDING,
			);
		}
	});

	test("every matrix row has one cell per column", () => {
		for (const [, rows] of MATRIX)
			for (const [label, , cells] of rows)
				expect([label, cells.length]).toEqual([label, COLUMNS.length]);
	});
});

describe("the rendered page", () => {
	if (!existsSync(join(BUILD, "pricing.html")))
		throw new Error(
			"No build/pricing.html: run `bun run build` before `bun test`",
		);
	const html = readFileSync(join(BUILD, "pricing.html"), "utf8");
	const markdown = readFileSync(join(BUILD, "pricing.md"), "utf8");
	const text = (fragment: string) =>
		fragment
			.replace(/<[^>]+>/g, "")
			.replace(/\s+/g, " ")
			.trim();
	/** The comparison matrix's cells for one row, by its label. */
	const matrixRow = (label: string): string[] => {
		const start = html.indexOf(`>${label}<`);
		expect(start).toBeGreaterThan(-1);
		const row = html.slice(start, html.indexOf("</tr>", start));
		return [...row.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map((match) =>
			text(match[1] ?? ""),
		);
	};

	test("cards show each plan's monthly standard price (the page's default state)", () => {
		for (const plan of TRIFOLD_PLANS) {
			const start = html.indexOf(`id="plan-${plan.id}"`);
			expect(start).toBeGreaterThan(-1);
			const price = html
				.slice(start)
				.match(/<span[^>]*>(\$[\d,]+)<\/span>/)?.[1];
			expect(price).toBe(dollars(plan.monthly.std));
		}
	});

	test("the matrix shows the catalog's events and credits a month", () => {
		const middle = (cells: string[]) => cells.slice(1, -1);
		expect(middle(matrixRow("Ledger events a month"))).toEqual(
			TRIFOLD_PLANS.map((plan) => count(plan.events)),
		);
		expect(middle(matrixRow("Credits a month"))).toEqual(
			TRIFOLD_PLANS.map((plan) => count(plan.credits)),
		);
	});

	test("pricing.md lists every catalog price: standard monthly and annual, non-profit monthly only", () => {
		for (const plan of paid) {
			const row = markdown
				.split("\n")
				.find((line) => line.startsWith(`| ${plan.name} |`));
			const cells = [
				plan.name,
				`${dollars(plan.monthly.std)}/mo`,
				`${dollars(plan.yearly / 12)}/mo, billed ${dollars(plan.yearly)} a year`,
				`${dollars(plan.monthly.np)}/mo`,
			];
			expect(row).toBe(
				`| ${cells.join(" | ")} | ${count(plan.events)} (${PLANS.find((entry) => entry.id === plan.id)?.families.toLowerCase()}) |`,
			);
		}
	});

	test("the FAQ says the annual and non-profit discounts don't stack", () => {
		expect(markdown).toContain("Do the annual and non-profit discounts stack?");
		expect(markdown).toContain(
			"No. Verified non-profits and co-ops pay about half, billed monthly.",
		);
	});
});
