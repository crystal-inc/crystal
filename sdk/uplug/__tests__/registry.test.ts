import { describe, it, expect } from 'vitest';
import { COMPAT_REGISTRY, assertRegistryTotal, supportFor, type CompatEntry } from '../src/registry';
import { HOST_IDS } from '../src/host';

describe('compat registry (SSOT)', () => {
  it('is total: every entry covers every host', () => {
    expect(() => assertRegistryTotal()).not.toThrow();
  });

  it('every Core method is "map" on all three hosts', () => {
    for (const e of COMPAT_REGISTRY.filter((x) => x.tier === 'core')) {
      for (const h of HOST_IDS) {
        expect(e.hosts[h]).toBe('map');
      }
    }
  });

  it('records the factual gap: variables are unavailable on penpot', () => {
    expect(supportFor('variables.set', 'penpot')).toBe('unavailable');
    expect(supportFor('variables.set', 'figma')).toBe('map');
  });

  it('records the corner-radius Core row (per-corner)', () => {
    const e = COMPAT_REGISTRY.find((x) => x.method === 'node.cornerRadius');
    expect(e?.tier).toBe('core');
  });

  it('degrade-catches boolean ops as host-specific on glaze', () => {
    expect(supportFor('node.booleanOp', 'glaze')).toBe('degrade');
  });

  it('rejects a Core entry that is not "map" on every host', () => {
    const bad: CompatEntry[] = [
      { method: 'node.create', tier: 'core', async: false, hosts: { figma: 'map', glaze: 'map', penpot: 'degrade' } },
    ];
    expect(() => assertRegistryTotal(bad)).toThrow();
  });

  it('rejects a duplicate method', () => {
    const bad: CompatEntry[] = [
      { method: 'node.create', tier: 'core', async: false, hosts: { figma: 'map', glaze: 'map', penpot: 'map' } },
      { method: 'node.create', tier: 'core', async: false, hosts: { figma: 'map', glaze: 'map', penpot: 'map' } },
    ];
    expect(() => assertRegistryTotal(bad)).toThrow();
  });

  it('rejects an entry missing a host key', () => {
    const bad = [
      { method: 'node.create', tier: 'core', async: false, hosts: { figma: 'map', glaze: 'map' } } as CompatEntry,
    ];
    expect(() => assertRegistryTotal(bad)).toThrow();
  });
});
