// Temporary stub — Task 3 replaces this with `createPenpotBackend`, mirroring
// the figma backend (shared engine + a single penpot adapter module). The
// `@uplug/sdk/penpot` subpath is wired now so a non-penpot bundle never pulls
// penpot code (guarded by the adapter-isolation test).
export const PENPOT_ADAPTER = 'penpot';
