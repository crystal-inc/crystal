/**
 * The reviewed `PLAN_45` client-observable carve-out.
 *
 * Completion addendum `FC-42-08` assigns every one of the 4,784 physical
 * coverage rows one delivery slice from two parts: a deterministic BASE derived
 * from the row's module (`PROFILE` → `PLAN_42`; `M`/`A`/`B` → `PLAN_43`;
 * `C`/`RB` → `PLAN_44`), and this list — the rows whose behaviour is observable
 * ONLY through client code under `packages/client/product`, `apps/web` or
 * `apps/native`, which move to `PLAN_45`.
 *
 * ## Why this is a frozen literal and never a computation
 *
 * The addendum says the carve-out "is materialized as an explicit reviewed ID
 * list in a committed source file, reviewed row by row alongside the profile
 * projection, and is not derived from module prefixes." Two things follow, and
 * both are load-bearing:
 *
 * - It is **not a prefix rule.** No module, node-id prefix or path glob decides
 *   membership. A row is in this list because someone read that row.
 * - It is **not recomputed at validation time.** The delivery slice CONSTRAINS
 *   the implementation; if the generator re-derived membership from whatever
 *   registrations happen to exist on disk, the assignment would silently follow
 *   the implementation instead, and `LATER_SLICE_REGISTRATION_PRESENT` could
 *   never fire — the very check that catches a row delivered before its slice.
 *
 * ## How the initial list was derived (one-time authoring step, 2026-09-01)
 *
 * Every row was classified by the registrations covering it, using the AST
 * discovery in `validate-implementation-coverage.mjs` over the default
 * registration roots. A row qualified when EVERY registration covering it
 * resolved to a client registration root (`packages/client/product`,
 * `apps/web`, `apps/native`) and NONE resolved to a server or workspace root.
 * Rows with no registration at all keep their base slice — an absent
 * registration says nothing about where the behaviour will be observable, and
 * guessing would be exactly the prefix rule the addendum forbids.
 *
 * At the time of derivation the discovery reported 22 registrations covering 48
 * physical rows, and every one of them resolved to a server root under
 * `.private/crystal-server/apps/server/src/features/frontier-*`. Zero rows
 * qualified, so the reviewed list is empty.
 *
 * **An empty list is a finding, not a placeholder.** It records that no
 * client-observable coverage registration exists yet — Plan 45's client
 * integration cutover has not landed. When it does, its rows are added here BY
 * REVIEW, and the base rule keeps constraining everything else. Re-running the
 * derivation is how a reviewer finds CANDIDATES; it is not how the list
 * changes.
 */

/**
 * Inventory keys (`${kind}:${algorithmId}`) of the reviewed client-observable
 * rows. Sorted and duplicate-free; a key that matches no physical row is a
 * stale-list defect and is rejected by `buildDeliverySliceByInventoryKey`.
 */
export const PLAN_45_CLIENT_OBSERVABLE_INVENTORY_KEYS = Object.freeze([]);

/**
 * The same list as `[inventoryKey, deliverySlice]` override pairs. Every
 * carve-out entry targets `PLAN_45`; the generator still checks that the move
 * is to a LATER slice than the row's base, so this file can never pull a row
 * forward.
 */
export const PLAN_45_CLIENT_OBSERVABLE_DELIVERY_SLICE_OVERRIDES = Object.freeze(
  PLAN_45_CLIENT_OBSERVABLE_INVENTORY_KEYS.map((inventoryKey) =>
    Object.freeze([inventoryKey, 'PLAN_45']),
  ),
);
