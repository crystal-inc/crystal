import { describe, it, expect } from 'vitest';
import {
  CAPABILITIES,
  supportFor,
  assertRegistryTotal,
  descriptorForConfigField,
  configFields,
  targetKindsFor,
  type CapabilityDescriptor,
} from '../../src/capabilities/descriptor';
import { HOST_IDS } from '../../src/host';
import { routeSetOp } from '../../src/ir/route';
import { nodeId } from '../../src/ir/operation';

describe('capability descriptor SSOT', () => {
  it('is total (every row covers every host) and Core rows are map everywhere', () => {
    expect(() => assertRegistryTotal()).not.toThrow();
  });

  it('maps the golden-probed variable creation slice on every host', () => {
    expect(supportFor('variables.createSet', 'penpot')).toBe('map');
    expect(supportFor('variables.set', 'penpot')).toBe('map');
  });

  it('maps config field "fills" to a descriptor with a set-fills op', () => {
    const d = descriptorForConfigField('fills');
    expect(d?.op).toBe('set-fills');
  });

  it('every configField is unique and resolvable', () => {
    const fields = [...configFields()];
    for (const f of fields) expect(descriptorForConfigField(f)).toBeDefined();
  });

  it('node.transform carries a set-scalar op and figma/crystal/penpot all map', () => {
    const d = CAPABILITIES.find((c) => c.method === 'node.transform');
    expect(d?.op).toBe('set-scalar');
    for (const h of HOST_IDS) expect(d?.hosts[h]).toBe('map');
  });

  it('the two gradient rows split the answer figma gives differently for linear and radial', () => {
    // The neutral IR expresses only linear + radial gradients (no angular/diamond),
    // and figma answers differently for each: a linear gradient maps, a radial one
    // is refused outright by `convert/figma/paint`. CRY-168 split them into two
    // rows for exactly that reason — one widened `fills` row forced a single word
    // to cover both, and `degrade` was the word, so the registry claimed a radial
    // gradient crossed with a loss when it did not cross at all.
    expect(supportFor('node.gradientFill', 'figma')).toBe('degrade');
    expect(supportFor('node.gradientFill', 'penpot')).toBe('map');
    expect(supportFor('node.gradientFill', 'crystal')).toBe('map');

    expect(supportFor('node.radialGradientFill', 'figma')).toBe('unavailable');
    expect(supportFor('node.radialGradientFill', 'penpot')).toBe('map');
    expect(supportFor('node.radialGradientFill', 'crystal')).toBe('map');
  });

  it('routes image fills through whole-fill replacement with honest host support', () => {
    const imageFill = CAPABILITIES.find((c) => c.method === 'node.imageFill');
    const imageAdjust = CAPABILITIES.find((c) => c.method === 'node.imageAdjust');
    expect(imageFill).toMatchObject({ route: 'operation', op: 'set-fills' });
    expect(imageAdjust).toMatchObject({ route: 'operation', op: 'set-image-properties' });
    expect(imageFill?.hosts).toEqual({ figma: 'map', crystal: 'map', penpot: 'unavailable' });
    expect(imageAdjust?.hosts).toEqual({ figma: 'map', crystal: 'map', penpot: 'unavailable' });
  });

  it('node.constraints now maps on ALL hosts + carries a set-constraints op (crystal flip)', () => {
    // The neutral 5-value superset makes figma <-> penpot lossless through crystal.
    for (const h of HOST_IDS) expect(supportFor('node.constraints', h)).toBe('map');
    const d = CAPABILITIES.find((c) => c.method === 'node.constraints');
    expect(d?.op).toBe('set-constraints');
    expect(d?.configField).toBe('constraints');
  });

  it('config field "constraints" resolves to the set-constraints op', () => {
    expect(descriptorForConfigField('constraints')?.op).toBe('set-constraints');
  });

  it('runtime.events (R2) maps on all three hosts and is an extended (not core) runtime row', () => {
    // Event subscription — the neutral intersection (selectionchange + pagechange
    // + merged documentchange) maps on all three; the full host kind sets diverge
    // (penpot has no documentchange/themechange stream), so it's `extended`.
    for (const h of HOST_IDS) expect(supportFor('runtime.events', h)).toBe('map');
    const d = CAPABILITIES.find((c) => c.method === 'runtime.events');
    expect(d?.tier).toBe('extended');
    expect(d?.op).toBeNull();
  });

  it('runtime.ui (R4) maps on all three hosts and is an extended (not core) runtime row', () => {
    // The iframe UI host + postMessage bridge. The neutral capability maps on all
    // three, but the plugin-facing envelopes diverge (figma { pluginMessage } wrap
    // both ways vs penpot pass-through), so it's `extended`, not lossless-common core.
    for (const h of HOST_IDS) expect(supportFor('runtime.ui', h)).toBe('map');
    const d = CAPABILITIES.find((c) => c.method === 'runtime.ui');
    expect(d?.tier).toBe('extended');
    expect(d?.op).toBeNull();
  });

  it('runtime side-channels (R5) report honest per-host stances', () => {
    // notify: figma full (msg+timeout+error+button+cancel); penpot has no notify →
    // degrade to a buttonless crystal toast; crystal backs it.
    expect(supportFor('runtime.notify', 'figma')).toBe('map');
    expect(supportFor('runtime.notify', 'penpot')).toBe('degrade');
    expect(supportFor('runtime.notify', 'crystal')).toBe('map');

    // viewport: center/zoom/scrollAndZoomIntoView map on all three (→ focusBounds).
    for (const h of HOST_IDS) expect(supportFor('runtime.viewport', h)).toBe('map');

    // image: figma createImage/getImageByHash map; penpot uploadMediaData is a
    // DIFFERENT shape (async, name+mimeType, ImageData.id) → degrade.
    expect(supportFor('runtime.image', 'figma')).toBe('map');
    expect(supportFor('runtime.image', 'penpot')).toBe('degrade');
    expect(supportFor('runtime.image', 'crystal')).toBe('map');

    // clientStorage: figma maps; penpot has NONE → UNAVAILABLE (never constructed).
    expect(supportFor('runtime.clientStorage', 'figma')).toBe('map');
    expect(supportFor('runtime.clientStorage', 'penpot')).toBe('unavailable');
    expect(supportFor('runtime.clientStorage', 'crystal')).toBe('map');

    // fonts: figma loadFontAsync/listAvailableFontsAsync map; penpot loads fonts
    // implicitly + rich Font model → degrade (family listing only).
    expect(supportFor('runtime.fonts', 'figma')).toBe('map');
    expect(supportFor('runtime.fonts', 'penpot')).toBe('degrade');
    expect(supportFor('runtime.fonts', 'crystal')).toBe('map');

    // all R5 rows are extended (plugin-facing shapes diverge), no write op.
    for (const method of ['runtime.notify', 'runtime.viewport', 'runtime.image', 'runtime.clientStorage', 'runtime.fonts']) {
      const d = CAPABILITIES.find((c) => c.method === method);
      expect(d?.tier).toBe('extended');
      expect(d?.op).toBeNull();
    }
  });

  it('node.export.* (D): every encoded format maps on all hosts — descriptor-honest', () => {
    // A row per format so the per-host cell reflects what the adapter ACTUALLY does.
    for (const fmt of ['png', 'jpg', 'svg', 'pdf'] as const) {
      for (const h of HOST_IDS) expect(supportFor(`node.export.${fmt}`, h)).toBe('map');
    }
    // Export is a READ — extended tier, no write op, no create-config field.
    for (const fmt of ['png', 'jpg', 'svg', 'pdf'] as const) {
      const d = CAPABILITIES.find((c) => c.method === `node.export.${fmt}`);
      expect(d?.tier).toBe('extended');
      expect(d?.op).toBeNull();
      expect(d?.configField).toBeNull();
      expect(d?.async).toBe(true);
    }
  });

  it('owns target-specific export policy in the descriptor', () => {
    expect(targetKindsFor('node.export.pdf')).toEqual(['slice']);
    expect(targetKindsFor('node.export.png')).toBeUndefined();
  });

  it('node.variantProps: crystal and figma map, penpot is unavailable without a per-instance setter', () => {
    // C1 gave crystal a real VARIANT-axis model (parse `Prop=Value` names → axes +
    // a total combo→variant resolver), so the crystal cell flips degrade → map.
    expect(supportFor('node.variantProps', 'crystal')).toBe('map');
    // figma: instance.variantProperties (read) + setProperties (write) map 1:1.
    expect(supportFor('node.variantProps', 'figma')).toBe('map');
    // Penpot's variant API is library-granularity, while this neutral operation
    // targets an instance. Its real adapter preflight always rejects the write.
    expect(supportFor('node.variantProps', 'penpot')).toBe('unavailable');
    const d = CAPABILITIES.find((c) => c.method === 'node.variantProps');
    expect(d?.tier).toBe('host-specific');
    expect(d?.op).toBe('set-component-property');
  });

  it('node.componentProperties: typed props map on figma/crystal, unavailable on penpot (penpot#7518)', () => {
    // Distinct from node.variantProps — the typed BOOLEAN/TEXT/INSTANCE_SWAP model.
    // figma componentPropertyDefinitions + setProperties map 1:1; crystal has the
    // native typed carriers (BOOLEAN authorable + resolved end-to-end via CP-C);
    // penpot's plugin surface has no typed component-property model → unavailable.
    expect(supportFor('node.componentProperties', 'figma')).toBe('map');
    expect(supportFor('node.componentProperties', 'crystal')).toBe('map');
    expect(supportFor('node.componentProperties', 'penpot')).toBe('unavailable');
    const d = CAPABILITIES.find((c) => c.method === 'node.componentProperties');
    expect(d?.tier).toBe('host-specific');
    expect(d?.op).toBe('set-component-property');
  });

  it('node.dropShadow OWNS the shared `effects` field; innerShadow/layerBlur share its set-effects route', () => {
    // The effects-write flip: `node.dropShadow` is the representative row that owns
    // the `effects` create-config field (like solidFill owns `fills`). ONE field
    // carries every effect kind, so innerShadow/layerBlur need no configField but
    // explicitly name the shared set-effects operation.
    const drop = CAPABILITIES.find((c) => c.method === 'node.dropShadow');
    expect(drop?.op).toBe('set-effects');
    expect(drop?.configField).toBe('effects');
    for (const h of HOST_IDS) expect(drop?.hosts[h]).toBe('map');

    for (const method of ['node.innerShadow', 'node.layerBlur']) {
      const d = CAPABILITIES.find((c) => c.method === method);
      expect(d?.op).toBe('set-effects');
      expect(d?.configField).toBeNull();
      for (const h of HOST_IDS) expect(d?.hosts[h]).toBe('map');
    }

    // `effects` resolves to the dropShadow row, and routes to the set-effects op.
    expect(descriptorForConfigField('effects')?.method).toBe('node.dropShadow');
    expect(descriptorForConfigField('effects')?.op).toBe('set-effects');
    expect(configFields().has('effects')).toBe(true);
  });

  it('node.solidStroke now maps natively on all three hosts (figma + penpot stroke write wired)', () => {
    // The crystal adapter maps strokes natively (strokeToHost); the figma + penpot
    // adapters now wire the write path too (figma node-level strokes/weight/align;
    // penpot per-stroke Shape.strokes), so the row advertises `map` everywhere.
    expect(supportFor('node.solidStroke', 'crystal')).toBe('map');
    expect(supportFor('node.solidStroke', 'figma')).toBe('map');
    expect(supportFor('node.solidStroke', 'penpot')).toBe('map');

    // Still an Extended row — dash-preset loss on penpot is captured by the
    // separate `node.strokeDash` row, so `solidStroke` mapping doesn't over-claim.
    const d = CAPABILITIES.find((c) => c.method === 'node.solidStroke');
    expect(d?.tier).toBe('extended');
  });

  it('node.perSideStroke: figma + crystal map, penpot degrades (no individual stroke widths) — mirrors node.strokeDash', () => {
    // Per-side stroke width rides the shared set-strokes operation. figma exposes
    // strokeTop/Right/Bottom/LeftWeight and crystal the native per-side StrokeWeight
    // (both map); penpot has only one strokeWidth → a loud collapse-to-uniform degrade.
    expect(supportFor('node.perSideStroke', 'figma')).toBe('map');
    expect(supportFor('node.perSideStroke', 'crystal')).toBe('map');
    expect(supportFor('node.perSideStroke', 'penpot')).toBe('degrade');
    const d = CAPABILITIES.find((c) => c.method === 'node.perSideStroke');
    expect(d?.tier).toBe('extended');
    expect(d?.op).toBe('set-strokes');
    expect(d?.configField).toBeNull();
  });

  it('keeps text.characters as the read route and exposes plain-text replacement separately', () => {
    const d = CAPABILITIES.find((c) => c.method === 'text.characters');
    expect(d?.op).toBeNull();
    expect(d?.configField).toBeNull();
    for (const h of HOST_IDS) expect(supportFor('text.characters', h)).toBe('map');

    const write = CAPABILITIES.find((c) => c.method === 'text.setCharacters');
    expect(write).toMatchObject({ route: 'operation', op: 'set-text', configField: 'characters' });
    expect(configFields().has('characters')).toBe(true);
    expect(descriptorForConfigField('characters')).toBe(write);
    expect(routeSetOp('characters', nodeId('n'), 'hi')).toEqual({
      kind: 'set-text',
      ref: nodeId('n'),
      characters: 'hi',
    });
  });
});

// Coverage migrated verbatim from the retired __tests__/registry.test.ts so no
// facts / totality-guard negative paths are lost when COMPAT_REGISTRY folds in.
describe('compat facts (folded into the descriptor)', () => {
  it('is total: every entry covers every host', () => {
    expect(() => assertRegistryTotal()).not.toThrow();
  });

  it('every Core method is "map" on all three hosts', () => {
    for (const e of CAPABILITIES.filter((x) => x.tier === 'core')) {
      for (const h of HOST_IDS) {
        expect(e.hosts[h]).toBe('map');
      }
    }
  });

  it('records variable creation as an exact common route', () => {
    expect(supportFor('variables.set', 'penpot')).toBe('map');
    expect(supportFor('variables.set', 'figma')).toBe('map');
    expect(supportFor('variables.set', 'crystal')).toBe('map');
  });

  it('records the corner-radius Core row (per-corner)', () => {
    const e = CAPABILITIES.find((x) => x.method === 'node.cornerRadius');
    expect(e?.tier).toBe('core');
  });

  it('never lets an UNAVAILABLE row claim a spelling an available one also owns', () => {
    // The analyzer indexes `syntax` by spelling, so a row blocked on every host
    // that claims `writes: ['fills']` makes `uplug check --strict` refuse every
    // plugin that sets a fill. `node.paintVisible` did exactly that: the lost
    // value is a field on a PAINT, which no neutral spelling reaches, so its
    // honest entry is no syntax at all.
    const available = new Map<string, string[]>();
    const blocked = new Map<string, string[]>();
    for (const descriptor of CAPABILITIES) {
      const everywhereUnavailable = HOST_IDS.every((host) => descriptor.hosts[host] === 'unavailable');
      const into = everywhereUnavailable ? blocked : available;
      for (const channel of ['calls', 'qualifiedCalls', 'writes', 'reads', 'config'] as const) {
        for (const spelling of descriptor.syntax?.[channel] ?? []) {
          const key = `${channel}:${spelling}`;
          const owners = into.get(key);
          if (owners === undefined) into.set(key, [descriptor.method]);
          else owners.push(descriptor.method);
        }
      }
    }

    const collisions = [...blocked.keys()].filter((spelling) => available.has(spelling));
    expect(collisions).toEqual([]);
  });

  it('keeps deferred boolean ops unavailable on every host', () => {
    for (const host of HOST_IDS) expect(supportFor('node.booleanOp', host)).toBe('unavailable');
  });

  it('rejects a Core entry that is not "map" on every host', () => {
    const bad: CapabilityDescriptor[] = [
      { method: 'node.create', route: 'operation', tier: 'core', configField: null, op: 'create', syntax: { calls: ['createRectangle'] }, async: false, hosts: { figma: 'map', crystal: 'map', penpot: 'degrade' } },
    ];
    expect(() => assertRegistryTotal(bad)).toThrow();
  });

  it('rejects a duplicate method', () => {
    const bad: CapabilityDescriptor[] = [
      { method: 'node.create', route: 'operation', tier: 'core', configField: null, op: 'create', syntax: { calls: ['createRectangle'] }, async: false, hosts: { figma: 'map', crystal: 'map', penpot: 'map' } },
      { method: 'node.create', route: 'operation', tier: 'core', configField: null, op: 'create', syntax: { calls: ['createRectangle'] }, async: false, hosts: { figma: 'map', crystal: 'map', penpot: 'map' } },
    ];
    expect(() => assertRegistryTotal(bad)).toThrow();
  });

  it('rejects an entry missing a host key', () => {
    const bad = [
      { method: 'node.create', route: 'operation', tier: 'core', configField: null, op: 'create', syntax: { calls: ['createRectangle'] }, async: false, hosts: { figma: 'map', crystal: 'map' } } as unknown as CapabilityDescriptor,
    ];
    expect(() => assertRegistryTotal(bad)).toThrow();
  });
});
