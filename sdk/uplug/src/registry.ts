import { HOST_IDS, type HostId, type Tier } from './host';

export type Support = 'map' | 'emulate' | 'degrade' | 'unavailable';

export interface CompatEntry {
  method: string;
  tier: Tier;
  /** async on universal.* (async-max: async if async on ANY host). */
  async: boolean;
  hosts: Record<HostId, Support>;
  note?: string;
}

const M = (hosts: Record<HostId, Support>) => hosts;

/** Single source of truth. Later tasks/plans codegen the typed surface from this. */
export const COMPAT_REGISTRY: readonly CompatEntry[] = [
  // ---- Core (lossless-common; must be 'map' on all hosts) ----
  { method: 'node.create',       tier: 'core', async: false, hosts: M({ figma: 'map', glaze: 'map', penpot: 'map' }), note: 'rect·ellipse·frame(=board)·text·path' },
  { method: 'node.remove',       tier: 'core', async: false, hosts: M({ figma: 'map', glaze: 'map', penpot: 'map' }) },
  { method: 'node.reparent',     tier: 'core', async: false, hosts: M({ figma: 'map', glaze: 'map', penpot: 'map' }) },
  { method: 'node.transform',    tier: 'core', async: false, hosts: M({ figma: 'map', glaze: 'map', penpot: 'map' }), note: 'x,y,rotation; w/h via resize()' },
  { method: 'node.opacity',      tier: 'core', async: false, hosts: M({ figma: 'map', glaze: 'map', penpot: 'map' }) },
  { method: 'node.visible',      tier: 'core', async: false, hosts: M({ figma: 'map', glaze: 'map', penpot: 'map' }) },
  { method: 'node.locked',       tier: 'core', async: false, hosts: M({ figma: 'map', glaze: 'map', penpot: 'map' }) },
  { method: 'node.blendMode',    tier: 'core', async: false, hosts: M({ figma: 'map', glaze: 'map', penpot: 'map' }), note: 'casing map + 2 Figma-only degrade' },
  { method: 'node.cornerRadius', tier: 'core', async: false, hosts: M({ figma: 'map', glaze: 'map', penpot: 'map' }), note: 'uniform AND per-corner' },
  { method: 'node.solidFill',    tier: 'core', async: false, hosts: M({ figma: 'map', glaze: 'map', penpot: 'map' }) },
  { method: 'node.solidStroke',  tier: 'core', async: false, hosts: M({ figma: 'map', glaze: 'map', penpot: 'map' }) },
  { method: 'node.dropShadow',   tier: 'core', async: false, hosts: M({ figma: 'map', glaze: 'map', penpot: 'map' }) },
  { method: 'node.innerShadow',  tier: 'core', async: false, hosts: M({ figma: 'map', glaze: 'map', penpot: 'map' }) },
  { method: 'node.layerBlur',    tier: 'core', async: false, hosts: M({ figma: 'map', glaze: 'map', penpot: 'map' }) },
  { method: 'text.characters',   tier: 'core', async: true,  hosts: M({ figma: 'map', glaze: 'map', penpot: 'map' }), note: 'GETTER only' },
  { method: 'selection.read',    tier: 'core', async: true,  hosts: M({ figma: 'map', glaze: 'map', penpot: 'map' }) },
  { method: 'pluginData.set',    tier: 'core', async: false, hosts: M({ figma: 'map', glaze: 'map', penpot: 'map' }) },

  // ---- Extended (emulate/degrade per host) ----
  { method: 'node.gradientFill', tier: 'extended', async: false, hosts: M({ figma: 'map', glaze: 'emulate', penpot: 'degrade' }), note: '3 incompatible models; angular/diamond degrade on penpot' },
  { method: 'node.imageFill',    tier: 'extended', async: true,  hosts: M({ figma: 'map', glaze: 'map', penpot: 'degrade' }), note: 'async on penpot (uploadMedia); scaleMode degrade' },
  { method: 'text.setCharacters',tier: 'extended', async: true,  hosts: M({ figma: 'map', glaze: 'degrade', penpot: 'map' }), note: 'glaze setter drops lists/structure' },
  { method: 'node.autoLayoutFlex',tier: 'extended', async: false, hosts: M({ figma: 'map', glaze: 'emulate', penpot: 'map' }) },
  { method: 'node.strokeDash',   tier: 'extended', async: false, hosts: M({ figma: 'map', glaze: 'degrade', penpot: 'degrade' }), note: 'figma number[] vs penpot enum; glaze none' },
  { method: 'node.group',        tier: 'extended', async: false, hosts: M({ figma: 'map', glaze: 'degrade', penpot: 'map' }), note: 'glaze has no group primitive -> frame' },

  // ---- Host-specific (raw only) ----
  { method: 'node.constraints',  tier: 'host-specific', async: false, hosts: M({ figma: 'map', glaze: 'unavailable', penpot: 'map' }), note: 'glaze gap; enum mismatch even figma<->penpot' },
  { method: 'node.booleanOp',    tier: 'host-specific', async: false, hosts: M({ figma: 'map', glaze: 'degrade', penpot: 'map' }), note: 'glaze flattens to static path' },
  { method: 'node.autoLayoutGrid',tier: 'host-specific', async: false, hosts: M({ figma: 'map', glaze: 'unavailable', penpot: 'map' }) },
  { method: 'node.variantProps', tier: 'host-specific', async: false, hosts: M({ figma: 'map', glaze: 'degrade', penpot: 'map' }), note: '3 incompatible variant models' },
  { method: 'variables.set',     tier: 'host-specific', async: true,  hosts: M({ figma: 'map', glaze: 'map', penpot: 'unavailable' }), note: 'penpot plugin surface has NO variables API' },
];

export function supportFor(method: string, host: HostId): Support | undefined {
  return COMPAT_REGISTRY.find((e) => e.method === method)?.hosts[host];
}

export function assertRegistryTotal(entries: readonly CompatEntry[] = COMPAT_REGISTRY): void {
  const seen = new Set<string>();
  for (const e of entries) {
    if (seen.has(e.method)) throw new Error(`duplicate registry method: ${e.method}`);
    seen.add(e.method);
    for (const h of HOST_IDS) {
      if (e.hosts[h] === undefined) throw new Error(`registry entry ${e.method} missing host ${h}`);
    }
    if (e.tier === 'core' && HOST_IDS.some((h) => e.hosts[h] !== 'map')) {
      throw new Error(`Core method ${e.method} must be "map" on all hosts`);
    }
  }
}
