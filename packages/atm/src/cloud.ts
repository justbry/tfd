/**
 * The Worker entry for the write side (`tfd/cloud`, plans/trifold-cloud/PLAN.md section 3.1): what a Durable Object
 * needs to run the engine and the reference webhook handler over its own SQLite and ship the outbox to an R2 binding, and
 * what a Worker needs to make a membership's Checkout Session. It imports the modules directly, not `index.ts`, which
 * pulls in `FolderStore` (`node:fs`), DuckDB and the CLI's helpers.
 *
 * - `durableSqlDatabase` is the `SqlDatabase` over `ctx.storage` (`transactionSync`, never nested).
 * - `loadSubjectRows` and `writeSubjectRows` read and write a subject's rows and revision in `atm_rows` and
 *   `atm_subjects` (`HANDLER_DDL`); a caller with its own tables reads and writes them itself.
 * - `subjectFromRows`, `runEngineCommand`, `rowChangesFromMutation`, `recordEngineCommand`, `appendToOutbox` and the booking commands are
 *   the engine's read-compute-write loop: read a subject's rows and revision, run a command, write the row changes
 *   under the revision (`StaleRevision`: re-read and retry) and record the events, all in one `transactionSync`.
 *
 * Ajv is in the bundle (the menu and policy modules import it) but never compiled here: `validateMenu` and
 * `resolvePolicy` are not exported, and a Worker refuses the code Ajv generates. Validate the menu and resolve the policy
 * where they are published (Bun or Node), and hand the results to the Worker. `tests/cloud-bundle.test.ts` holds the
 * bundle to that. Needs the `nodejs_compat` flag (`node:crypto`, `node:util`).
 *
 * The engine functions are typed here, as `index.ts` types them, because `@autumn/balance-engine`'s types must not
 * reach the declarations (`dist/cloud.d.ts` imports nothing but `./types.js`).
 */

import type { WorkerFullSubject } from "@autumn/balance-engine";
import * as adjust from "./billing/adjust.js";
import * as bookable from "./billing/bookable.js";
import * as rows from "./billing/rows.js";
import { runEngineCommand as run } from "./engine.js";
import { loadSubject, writeRows } from "./handler/stripe-webhook.js";
import {
	appendToOutbox as appendToOutboxImpl,
	recordEngineCommand as recordEngineCommandImpl,
} from "./ledger/outbox.js";
import type {
	AdjustCreditsInput,
	AdjustCreditsResult,
	AtmCatalogRow,
	AtmCommand,
	AtmCommandType,
	AtmEnv,
	AtmEvent,
	AtmIdentity,
	AtmMutation,
	AtmResultFor,
	AtmSubject,
	BillingRow,
	BookingResult,
	ConfirmBookingInput,
	ExpiredHold,
	GrantsState,
	HoldBookingInput,
	RecordEngineCommandInput,
	RecordedEvents,
	RowChanges,
	SettleBookingInput,
	SqlDatabase,
	StaleRevisionConstructor,
	SubjectRows,
} from "./types.js";

export { menuCatalogRows } from "./billing/grants.js";
export {
	checkoutParams,
	lookupKeyOf,
	tierPriceKey,
	toStripeForm,
	withPriceIds,
} from "./billing/stripe-menu.js";
export {
	type DurableSqlStorage,
	durableSqlDatabase,
} from "./handler/durable-sql.js";
export { HANDLER_DDL } from "./handler/schema.js";
export {
	signStripePayload,
	verifyStripeSignature,
} from "./handler/stripe-signature.js";
export { handleStripeWebhook } from "./handler/stripe-webhook.js";
export { shipOutbox } from "./ledger/ship.js";
export {
	R2BindingStore,
	type R2BucketBinding,
} from "./store/r2-binding-store.js";
export type {
	AdjustCreditsInput,
	AdjustCreditsRefusalReason,
	AdjustCreditsResult,
	AdjustKind,
	BillingPolicy,
	BillingRow,
	BookingContext,
	BookingResult,
	CheckoutParamsWithPrices,
	ConfirmBookingInput,
	ExpiredHold,
	GrantsState,
	HoldBookingInput,
	Interval,
	Menu,
	RecordEngineCommandInput,
	RecordedEvents,
	RowChanges,
	SettleBookingInput,
	ShipOutboxResult,
	SqlDatabase,
	SqlValue,
	SubjectRows,
	WebhookContext,
	WebhookDeps,
	WebhookResponse,
} from "./types.js";

// ---- The engine, over a subject's rows ----

/** Runs one engine command against a subject. Pure: nothing is read or written outside the arguments. */
export const runEngineCommand = <T extends AtmCommandType>({
	subject,
	command,
}: {
	subject: AtmSubject;
	command: AtmCommand & { type: T };
}): AtmResultFor<T> =>
	run({
		fullSubject: subject as unknown as WorkerFullSubject,
		command,
	}) as AtmResultFor<T>;

/** A subject's stored rows and revision in `atm_rows` and `atm_subjects` (none: revision 0, no rows). */
export const loadSubjectRows = (
	db: SqlDatabase,
	key: string,
): { rows: BillingRow[]; revision: number } => loadSubject(db, key);

/**
 * Writes row changes to `atm_rows` and `atm_subjects` under their expected revision; a revision that is not the expected
 * one is `StaleRevision`. Call it inside the transaction.
 */
export const writeSubjectRows = (db: SqlDatabase, changes: RowChanges): void =>
	writeRows(db, changes);

/** The engine's subject for a command: the rows joined with the catalog. Throws when there are no rows. */
export const subjectFromRows = (
	input: SubjectRows & { catalog: readonly AtmCatalogRow[] },
): AtmSubject => rows.subjectFromRows(input);

/** The writes a mutation makes to the stored rows, computed against the current rows and revision (else StaleRevision). */
export const rowChangesFromMutation = (input: {
	mutation: AtmMutation;
	rows: readonly BillingRow[];
	revision: number;
}): RowChanges => rows.rowChangesFromMutation(input);

/** The `GrantsState` stored with a subject's rows; no grants row is the empty state. */
export const grantsFromRows = (rowList: readonly BillingRow[]): GrantsState =>
	rows.grantsFromRows(rowList);

/** The grants row for a `GrantsState`: write it with the engine rows, under the same revision. */
export const grantsRow = (state: GrantsState): BillingRow =>
	rows.grantsRow(state);

/** Stable string for a subject: `<orgId>|<env>|<customerId>` plus `|<entityId>` for an entity. */
export const subjectKey = (identity: AtmIdentity): string =>
	rows.subjectKey(identity);

/** Thrown when the stored revision is not the one a mutation was computed against: re-read, recompute, retry. */
export const StaleRevision: StaleRevisionConstructor = rows.StaleRevision;
export type StaleRevision = InstanceType<StaleRevisionConstructor>;

/**
 * The one insert into `ledger_outbox`, for the events of a booking command (`BookingResult.events`) or any the caller
 * built itself. An event whose `idem` the outbox already holds in that env is left as it was. Runs in the caller's
 * transaction; returns the rows inserted.
 */
export const appendToOutbox = (
	db: SqlDatabase,
	events: readonly AtmEvent[],
	env: AtmEnv,
): number => appendToOutboxImpl(db, events, env);

/**
 * Appends the events of one engine command the caller ran to `ledger_outbox`. Call it inside the transaction that writes
 * the subject's rows, after the revision check: it opens none.
 */
export const recordEngineCommand = (
	input: RecordEngineCommandInput,
): RecordedEvents => recordEngineCommandImpl(input);

// ---- Bookings ----

/** Holds a booking's credits on an engine lock. Returns one write for the subject and its events; the same call twice is a replay. */
export const holdBooking = (input: HoldBookingInput): BookingResult =>
	bookable.holdBooking(input);

/** Spends what a booking holds: the session happened. With `credits`, spends only that many and gives the rest back in the same write. */
export const confirmBooking = (input: ConfirmBookingInput): BookingResult =>
	bookable.confirmBooking(input);

/** Gives back what a booking holds. */
export const releaseBooking = (input: SettleBookingInput): BookingResult =>
	bookable.releaseBooking(input);

/** A member's cancel: released before the cutoff, `policy.lateCancel` after it. */
export const cancelBooking = (input: SettleBookingInput): BookingResult =>
	bookable.cancelBooking(input);

/** The session passed and the member did not come: `policy.noShow`. */
export const noShowBooking = (input: SettleBookingInput): BookingResult =>
	bookable.noShowBooking(input);

/** The holds whose expiry has passed with nobody settling them, soonest first: a cron's worklist for `settleExpiredHold`. */
export const expiredHolds = (input: {
	rows: readonly BillingRow[];
	now: number;
}): ExpiredHold[] => bookable.expiredHolds(input);

/** Applies an expired hold's own expiry action. */
export const settleExpiredHold = (input: SettleBookingInput): BookingResult =>
	bookable.settleExpiredHold(input);

// ---- Credits ----

/** An admin's change to a holder's balance of one feature: a positive one makes a new credit row (a grant), a `correction` takes credits back. One `credit.adjusted`; the same command id again is a replay. */
export const adjustCredits = (input: AdjustCreditsInput): AdjustCreditsResult =>
	adjust.adjustCredits(input);
