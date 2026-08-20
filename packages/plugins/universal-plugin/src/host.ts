/** Supported target hosts. Order is alphabetical (f < g < p) — used verbatim everywhere. */
export type HostId = 'figma' | 'crystal' | 'penpot';

export const HOST_IDS: readonly HostId[] = ['figma', 'crystal', 'penpot'];

export type Tier = 'core' | 'extended' | 'host-specific';
