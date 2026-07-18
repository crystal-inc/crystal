// Public surface of @glaze/universal-plugin, grouped by role. The figma backend is NOT part
// of this barrel — it lives behind the `@glaze/universal-plugin/figma` subpath so a non-figma
// bundle never pulls figma code (guarded by the adapter-isolation test).

// --- SDK meta ---
export { SDK_API_VERSION } from './apiVersion';
export * from './version';
export * from './host';
export * from './errors';
export * from './degrade';
export * from './capabilities';
export * from './capabilities/descriptor';

// --- IR (neutral operation core) ---
// Operation, NodeKind, NodeSnapshot, CornerRadius, NodeId, nodeId,
// validateOps, dumpOps, InvalidOpError.
export * from './ir';
// The typed error `routeSetOp` throws when a `create` op's config carries an
// unmapped field — reachable at `backend.commit(ops)`, so a consumer must be
// able to `instanceof`-catch it. Surfaced by an EXPLICIT named re-export (NOT a
// barrel `export *` from './ir/route') so `routeSetOp` itself stays internal
// (Task 4 deliberately trimmed it from the public surface).
export { InvalidConfigFieldError } from './ir/route';

// --- Paint / stroke / effect value types ---
export * from './paint';
export * from './image';
export * from './stroke';
export * from './effect';
export * from './constraints';
export * from './layoutGrid';
export * from './flexLayout';
export * from './variable';

// --- Convert (host paint/stroke conversion contract) ---
export * from './pluginData';

// --- Convert (host paint/stroke conversion contract) ---
export type { ConversionResult, HostConverter } from './convert/HostConverter';

// --- Backend (host apply engine + adapter contract) ---
export type { HostBackend } from './backends/HostBackend';
export { createBackend } from './backends/engine';
export type { HostAdapter } from './backends/HostAdapter';

// --- Frontend (universal write surface) ---
// createUniversal + Universal, the staged edit surface (Tx, Staged, HydrationError),
// the one-shot shortcuts, and the create-config vocabulary.
export * from './frontends/universal/universal';
export * from './frontends/universal/recorder';
export * from './frontends/universal/shortcuts';
export * from './frontends/universal/create/config';
export * from './frontends/universal/create/defaults';
export type { EditOpts, EditReturn } from './frontends/universal/edit';
