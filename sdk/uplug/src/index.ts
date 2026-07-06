// Public surface of @uplug/sdk, grouped by role. The figma backend is NOT part
// of this barrel — it lives behind the `@uplug/sdk/figma` subpath so a non-figma
// bundle never pulls figma code (guarded by the adapter-isolation test).

// --- SDK meta ---
export { SDK_API_VERSION } from './apiVersion';
export * from './version';
export * from './host';
export * from './errors';
export * from './capabilities';
export * from './capabilities/descriptor';

// --- IR (neutral operation core) ---
// Operation, NodeKind, NodeSnapshot, CornerRadius, NodeId, nodeId,
// validateOps, dumpOps, InvalidOpError.
export * from './ir';

// --- Paint / stroke value types ---
export * from './paint';
export * from './stroke';

// --- Convert (host paint/stroke conversion contract) ---
export type { HostConverter } from './convert/HostConverter';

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
