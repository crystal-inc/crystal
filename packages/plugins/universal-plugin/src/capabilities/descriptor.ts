import { HOST_IDS, type HostId, type Tier } from '../host';
import type { Operation } from '../ir/operation';

export type Support = 'map' | 'emulate' | 'degrade' | 'unavailable';

/**
 * The create-config op a capability emits into the recorder / analyzer stream.
 * DERIVED from the real `Operation` stream (minus the ops that are NOT
 * config-driven set ops: `remove`, and `set-component-property` — the latter is
 * emitted directly by the façade's `setProperties`/`setVariantProperty`, never via
 * a create-config field, so no descriptor row maps it). This can never advertise a
 * write path the operation union doesn't actually carry — any op named in the
 * descriptor that isn't a real `Operation['kind']` is a compile error.
 * `operation.ts` does not import this module, so the `import type` is acyclic.
 */
export type OpKind = Exclude<Operation['kind'], 'remove' | 'set-component-property'>;

/**
 * The single source of truth for the write surface. Each row carries a
 * capability's per-host support (the retired COMPAT_REGISTRY facts, verbatim)
 * PLUS the create-config metadata later tasks derive from:
 *  - `configField` — the create-config field that maps to this capability
 *    (or `null` for capabilities with no create-config field, e.g. raw
 *    operations like remove/reparent or host-specific escape hatches).
 *  - `op` — the `OpKind` this capability emits (or `null`).
 *
 * Flip a capability's per-host support by editing ONE cell here.
 */
export interface CapabilityDescriptor {
  method: string;
  tier: Tier;
  configField: string | null;
  /**
   * Extra create-config fields this ONE capability owns beyond its
   * representative `configField`. `node.transform` is the sole capability for
   * every positional/identity scalar (x·y·width·height·rotation·name); the
   * descriptor keeps `x` as its representative field and lists the rest here,
   * so `descriptorForConfigField('width')` / `configFields()` resolve them from
   * the SAME row — the op is never duplicated into a parallel field→op map.
   */
  configFieldAliases?: readonly string[];
  op: OpKind | null;
  /** async on universal.* (async-max: async if async on ANY host). */
  async: boolean;
  hosts: Record<HostId, Support>;
  note?: string;
}

const M = (hosts: Record<HostId, Support>) => hosts;

export const CAPABILITIES: readonly CapabilityDescriptor[] = [
  // ---- Core (lossless-common; must be 'map' on all hosts) ----
  { method: 'node.create',       tier: 'core', configField: null,           op: 'create',      async: false, hosts: M({ figma: 'map', glaze: 'map', penpot: 'map' }), note: 'rect·ellipse·frame(=board)·text; line where the host has a primitive' },
  { method: 'node.create.line',  tier: 'extended', configField: null,       op: null,          async: false, hosts: M({ figma: 'map', glaze: 'map', penpot: 'unavailable' }), note: 'Penpot exposes no faithful two-point line primitive' },
  // Both host APIs expose remove/reparent, but the current neutral recorder/IR
  // does not route either operation end-to-end. Report unavailable until those
  // paths exist instead of approving source that the strict facades reject.
  { method: 'node.remove',       tier: 'extended', configField: null,       op: null,          async: false, hosts: M({ figma: 'unavailable', glaze: 'unavailable', penpot: 'unavailable' }) },
  { method: 'node.reparent',     tier: 'extended', configField: null,       op: null,          async: false, hosts: M({ figma: 'unavailable', glaze: 'unavailable', penpot: 'unavailable' }) },
  { method: 'node.transform',    tier: 'core', configField: 'x', configFieldAliases: ['y', 'width', 'height', 'rotation', 'name'], op: 'set-scalar',  async: false, hosts: M({ figma: 'map', glaze: 'map', penpot: 'map' }), note: 'x,y,width,height,rotation,name' },
  { method: 'node.opacity',      tier: 'core', configField: 'opacity',      op: 'set-scalar',  async: false, hosts: M({ figma: 'map', glaze: 'map', penpot: 'map' }) },
  { method: 'node.visible',      tier: 'core', configField: 'visible',      op: 'set-scalar',  async: false, hosts: M({ figma: 'map', glaze: 'map', penpot: 'map' }) },
  { method: 'node.locked',       tier: 'core', configField: 'locked',       op: 'set-scalar',  async: false, hosts: M({ figma: 'map', glaze: 'map', penpot: 'map' }) },
  { method: 'node.blendMode',    tier: 'core', configField: 'blendMode',    op: 'set-scalar',  async: false, hosts: M({ figma: 'map', glaze: 'map', penpot: 'map' }), note: 'casing map + 2 Figma-only degrade' },
  { method: 'node.cornerRadius', tier: 'core', configField: 'cornerRadius', op: 'set-corner',  async: false, hosts: M({ figma: 'map', glaze: 'map', penpot: 'map' }), note: 'uniform AND per-corner' },
  // TODO: Add masks after the mask data model and cross-host compositing contract are approved.
  { method: 'node.clipContent',  tier: 'core', configField: 'clipContent',  op: 'set-scalar',  async: false, hosts: M({ figma: 'map', glaze: 'map', penpot: 'map' }), note: 'frame/board clip toggle' },
  { method: 'node.solidFill',    tier: 'core', configField: 'fills',        op: 'set-fills',   async: false, hosts: M({ figma: 'map', glaze: 'map', penpot: 'map' }) },
  { method: 'node.dropShadow',   tier: 'core', configField: 'effects',      op: 'set-effects', async: false, hosts: M({ figma: 'map', glaze: 'map', penpot: 'map' }), note: 'the representative row that OWNS the shared `effects` create-config field (like solidFill owns `fills`). ONE `effects` field carries EVERY effect kind — drop/inner shadow + layer/background blur — so innerShadow/layerBlur need no configField/op (no runtime classification). figma node.effects[] (native); penpot PARTITIONS into shadows[]+a single blur; glaze buffers the effects component' },
  { method: 'node.innerShadow',  tier: 'core', configField: null,           op: null,          async: false, hosts: M({ figma: 'map', glaze: 'map', penpot: 'map' }), note: 'carried by the shared `effects` field (see node.dropShadow) — no own configField/op' },
  { method: 'node.layerBlur',    tier: 'core', configField: null,           op: null,          async: false, hosts: M({ figma: 'map', glaze: 'map', penpot: 'map' }), note: 'carried by the shared `effects` field (see node.dropShadow) — no own configField/op' },
  { method: 'text.characters',   tier: 'core', configField: null,           op: null,          async: true,  hosts: M({ figma: 'map', glaze: 'map', penpot: 'map' }), note: 'READ-ONLY getter (rich read). Every host exposes text content, so has() is honestly true — but NO adapter implements a characters WRITE. A set-scalar "characters" op throws Unavailable on all three (no entry in any adapter\'s SCALAR allowlist), so it carries NO configField/op: routing it via routeSetOp is refused (InvalidConfigFieldError), never advertised as a settable scalar it can\'t honour.' },
  // --- Rich reads (R1) — READ-only substrate (no write op). All three hosts expose
  //     children/parent/a rendered box, so these are lossless-common `map`. ---
  { method: 'node.children',     tier: 'core', configField: null,           op: null,          async: true,  hosts: M({ figma: 'map', glaze: 'map', penpot: 'map' }), note: 'rich read — childrenIds traversal (figma children / penpot children)' },
  { method: 'node.parent',       tier: 'core', configField: null,           op: null,          async: true,  hosts: M({ figma: 'map', glaze: 'map', penpot: 'map' }), note: 'rich read — parentId (figma parent / penpot parent)' },
  { method: 'node.renderedBounds',tier: 'core',configField: null,           op: null,          async: true,  hosts: M({ figma: 'map', glaze: 'map', penpot: 'map' }), note: 'rich read — figma absoluteBoundingBox / penpot bounds' },
  { method: 'selection.read',    tier: 'core', configField: null,           op: null,          async: true,  hosts: M({ figma: 'map', glaze: 'map', penpot: 'map' }) },
  { method: 'pluginData.set',    tier: 'core', configField: null,           op: null,          async: false, hosts: M({ figma: 'map', glaze: 'map', penpot: 'map' }) },

  // ---- Extended (emulate/degrade per host) ----
  // `node.gradientFill` shares the `fills` config field with `node.solidFill`
  // (a solid vs gradient paint is classified at runtime). `descriptorForConfigField('fills')`
  // returns the FIRST match (`node.solidFill`) by design — the paint-type
  // classifier picks the precise capability.
  { method: 'node.gradientFill', tier: 'extended', configField: 'fills',    op: 'set-fills',   async: false, hosts: M({ figma: 'degrade', glaze: 'map', penpot: 'map' }), note: 'linear maps on all hosts; radial degrades on figma (→ Unavailable) but is native on penpot/glaze. A 2×3 gradient TRANSFORM (rotation/shear) now rides on the neutral paint: glaze carries it 1:1, figma linear reshapes to gradientTransform 1:1 (same box→unit convention), penpot maps the axis via start/end handles but DROPS shear (its model has an implied perpendicular) — the axis-aligned `angle` stays the derived fallback' },
  { method: 'node.solidStroke',  tier: 'extended', configField: 'strokes',  op: 'set-strokes', async: false, hosts: M({ figma: 'map', glaze: 'map', penpot: 'map' }), note: 'solid stroke native on all three: glaze strokeToHost; figma node-level strokes/strokeWeight/strokeAlign(+dashPattern/strokeCap) — one shared scalar set, so a multi-stroke set that disagrees on weight/align/dash/cap is rejected (Unavailable, never a silent drop); penpot per-stroke Shape.strokes (clean N:N). Extended, not core: penpot dash-preset loss is captured by the separate node.strokeDash row, so solidStroke mapping does not over-claim' },
  { method: 'node.imageFill',    tier: 'extended', configField: null,       op: null,          async: true,  hosts: M({ figma: 'map', glaze: 'map', penpot: 'degrade' }), note: 'async on penpot (uploadMedia). scaleMode: figma FILL/FIT/CROP/TILE + glaze fill/contain/cover/crop/tile map; penpot has ONLY keepAspectRatio, so cover/crop/tile DEGRADE to keep-aspect and report (never silent)' },
  { method: 'node.imageAdjust',  tier: 'extended', configField: null,       op: null,          async: false, hosts: M({ figma: 'map', glaze: 'map', penpot: 'unavailable' }), note: 'per-image TONE cluster (exposure/contrast/saturation/temperature/tint/highlights/shadows, each -1..1) + a 2x3 CROP transform. figma ImagePaint.filters is the SAME seven fields (1:1) and imageTransform is the crop 2x3 (reshape) -> map. glaze carries both natively -> map. penpot plugin fills have NO tone-filter model -> UNAVAILABLE: a non-neutral adjust throws (never silent)' },
  { method: 'text.setCharacters',tier: 'extended', configField: null,       op: null,          async: true,  hosts: M({ figma: 'map', glaze: 'degrade', penpot: 'map' }), note: 'glaze setter drops lists/structure' },
  { method: 'node.autoLayoutFlex',tier: 'extended',configField: null,       op: null,          async: false, hosts: M({ figma: 'map', glaze: 'emulate', penpot: 'map' }), note: 'flex auto-layout: mode/align/gap/padding + per-child sizing. glaze now natively resolves BASELINE cross-align (figma counterAxisAlignItems:BASELINE, horizontal-only) AND per-child min/max width/height (figma minWidth/maxWidth/minHeight/maxHeight ↔ penpot flex-child min/max, both number|null, 1:1). BASELINE is a glaze/figma superset — penpot flex alignItems has NO baseline, so a penpot export DEGRADES baseline→center/end (descriptor-honest, never silent). Numeric flex-grow (Q2) same superset (hosts fill⇒1)' },
  // --- Runtime events (R2) — event subscription hub (no write op). The neutral
  //     intersection glaze can serve maps on all three hosts; the full host kind
  //     sets diverge (see note), so this is `extended`, not lossless-common core. ---
  { method: 'runtime.events',    tier: 'extended', configField: null,       op: null,          async: false, hosts: M({ figma: 'map', glaze: 'map', penpot: 'map' }), note: 'on/off event pump. Neutral kinds = selectionchange (←selectionChanged) + pagechange (←pageChanged) + documentchange (←nodeAdded/Changed/Removed merged). figma currentpagechange→pagechange; penpot lacks documentchange, and themechange/run/close have no surface backing → Unimplemented' },
  // --- Runtime UI host (R4) — iframe UI panel + postMessage bridge (no write op).
  //     The neutral PluginUI speaks UNWRAPPED payloads; each façade owns its envelope,
  //     so the plugin-facing shapes diverge (see note) → extended, not core. ---
  { method: 'runtime.ui',        tier: 'extended', configField: null,       op: null,          async: false, hosts: M({ figma: 'map', glaze: 'map', penpot: 'map' }), note: 'iframe UI host + postMessage bridge. figma showUI(inline html) wraps/unwraps the { pluginMessage } envelope in BOTH directions; penpot ui.open(url) + sendMessage/onMessage pass through (no wrapper); glaze hosts the sandboxed panel iframe. Neutral PluginUI = unwrapped payloads, each façade owns its envelope' },
  // --- Runtime side-channels (R5) — notify / viewport / image / clientStorage /
  //     fonts. Each is a neutral capability over a host-injected port (glaze backs
  //     them via the toaster / focusBounds / doc image registry / per-plugin IDB KV
  //     / font loader). Plugin-facing shapes diverge per host, so all `extended`. ---
  { method: 'runtime.notify',        tier: 'extended', configField: null,   op: null,          async: false, hosts: M({ figma: 'map', glaze: 'map', penpot: 'degrade' }), note: 'figma.notify(msg,{timeout,error,button})→{cancel()} maps fully. penpot has NO native notify → DEGRADE to a buttonless glaze toast (honest — still shows the user something). glaze backs it with the ui-kit Toaster' },
  { method: 'runtime.viewport',      tier: 'extended', configField: null,   op: null,          async: false, hosts: M({ figma: 'map', glaze: 'map', penpot: 'map' }),     note: 'figma viewport.center/zoom/scrollAndZoomIntoView(nodes) + penpot viewport.center/zoom/zoomIntoView(shapes) both map to glaze focusBounds + getViewport' },
  { method: 'runtime.image',         tier: 'extended', configField: null,   op: null,          async: true,  hosts: M({ figma: 'map', glaze: 'map', penpot: 'degrade' }), note: 'figma createImage(bytes)→{hash}/getImageByHash(hash) map to the glaze content-addressed doc image registry (surfaced async — the registry hashes/writes asynchronously). penpot uploadMediaData(name,data,mimeType)→ImageData is a DIFFERENT shape → DEGRADE: hash stands in as ImageData.id, width/height/keepAspectRatio dropped' },
  { method: 'runtime.clientStorage', tier: 'extended', configField: null,   op: null,          async: true,  hosts: M({ figma: 'map', glaze: 'map', penpot: 'unavailable' }), note: 'figma clientStorage.getAsync/setAsync/keysAsync/deleteAsync (per-plugin, ~1MB/value) maps to a per-plugin glaze IDB KV; the capability rejects over-cap set (never-silent). penpot has NO clientStorage → UNAVAILABLE: the penpot façade never constructs it, and penpot.clientStorage throws Unimplemented' },
  { method: 'runtime.fonts',         tier: 'extended', configField: null,   op: null,          async: true,  hosts: M({ figma: 'map', glaze: 'map', penpot: 'degrade' }), note: 'figma loadFontAsync({family,style}) + listAvailableFontsAsync() map to the glaze font loader (FONT_LIST + loadGoogleFont + awaitFontsReady). penpot loads fonts IMPLICITLY (no loadFontAsync) and its rich Font.applyToText/variants/findById have no neutral equivalent → DEGRADE: only the available-family listing crosses (penpot.fonts.all())' },
  // --- Runtime EXPORT (D) — figma node.exportAsync / penpot shape.export over the
  //     neutral `exportNode` capability (X1 svg serializer for svg, X2 render-core
  //     raster for png/jpg). A ROW PER FORMAT so the per-host cell is honest per
  //     format: png/jpg/svg map on all hosts; PDF has NO neutral pipeline (glaze
  //     produces no PDF; the per-host settings mapper turns a PDF request into a
  //     never-silent `Unavailable`, never a silent coercion) → unavailable
  //     everywhere in v1. Descriptor honesty (Rule 2): no over-reporting PDF. Export
  //     is a READ — no create-config field, no write op. ---
  { method: 'node.export.png', tier: 'extended', configField: null, op: null, async: true, hosts: M({ figma: 'map', glaze: 'map', penpot: 'map' }), note: 'PNG raster @scale (X2 render-core offscreen bake). figma exportAsync({format:"PNG"}) + penpot export({type:"png"}) → neutral exportNode(png) → bytes' },
  { method: 'node.export.jpg', tier: 'extended', configField: null, op: null, async: true, hosts: M({ figma: 'map', glaze: 'map', penpot: 'map' }), note: 'JPG raster @scale. figma {format:"JPG"} + penpot {type:"jpeg"} (jpeg→jpg) → neutral exportNode(jpg) → bytes' },
  { method: 'node.export.svg', tier: 'extended', configField: null, op: null, async: true, hosts: M({ figma: 'map', glaze: 'map', penpot: 'map' }), note: 'SVG STRING (X1 engine serializer). figma {format:"SVG"|"SVG_STRING"} + penpot {type:"svg"} → neutral exportNode(svg) → string' },
  { method: 'node.export.pdf', tier: 'extended', configField: null, op: null, async: true, hosts: M({ figma: 'unavailable', glaze: 'unavailable', penpot: 'unavailable' }), note: 'PDF is data-model only in v1 (glaze produces no PDF). The per-host settings mapper throws a never-silent Unavailable — NOT a silent coercion to another format. Descriptor-honest: unavailable on every host' },
  { method: 'node.strokeDash',   tier: 'extended', configField: null,       op: null,          async: false, hosts: M({ figma: 'map', glaze: 'map', penpot: 'degrade' }), note: 'per-stroke dash pattern + cap + phase. glaze NOW carries it natively (pattern/cap/dashOffset) -> map. figma dashPattern number[] + strokeCap map 1:1. penpot has only a strokeStyle ENUM (solid/dashed/dotted) -> DEGRADE: an arbitrary interval array snaps to the nearest preset and reports the loss (never silent)' },
  { method: 'node.group',        tier: 'extended', configField: null,       op: null,          async: false, hosts: M({ figma: 'map', glaze: 'degrade', penpot: 'map' }), note: 'glaze has no group primitive -> frame' },

  // ---- Host-specific (raw only) ----
  { method: 'node.constraints',  tier: 'host-specific', configField: 'constraints', op: 'set-constraints', async: false, hosts: M({ figma: 'map', glaze: 'map', penpot: 'map' }), note: 'glaze now has a native per-axis constraint component; the neutral 5-value superset (min/max/center/stretch/scale) makes figma (MIN|CENTER|MAX|STRETCH|SCALE) <-> penpot (left/right/leftright/center/scale) mapping LOSSLESS through glaze\'s neutral names' },
  // TODO: Add boolean operations after the live-versus-destructive node model is approved.
  { method: 'node.booleanOp',    tier: 'host-specific', configField: null,  op: null,          async: false, hosts: M({ figma: 'map', glaze: 'degrade', penpot: 'map' }), note: 'glaze flattens to static path' },
  { method: 'node.autoLayoutGrid',tier: 'host-specific',configField: 'layoutGrids', op: 'set-layout-grids', async: false, hosts: M({ figma: 'map', glaze: 'map', penpot: 'map' }), note: 'the LAYOUT-GRID OVERLAY (columns/rows/uniform-grid design aid on a frame), NOT CSS-grid auto-layout. glaze now has a native `layoutGrids` component → map. figma `frame.layoutGrids` (RowsColsLayoutGrid | GridLayoutGrid) and penpot board guides (GuideColumn | GuideRow | GuideSquare) both map through the neutral LayoutGrid superset (pattern columns/rows/grid + alignment min/max/center/stretch + count/size/gutter/margin + color)' },
  { method: 'node.variantProps', tier: 'host-specific', configField: null,  op: null,          async: false, hosts: M({ figma: 'map', glaze: 'map', penpot: 'degrade' }), note: 'glaze NOW has a native VARIANT-axis model (parse `Prop=Value` variant child names → axes + a total combo→variant resolver; instance values on componentProperties) → map. figma instance.variantProperties (read) + setProperties({Size:"Large"}) (write) map 1:1. penpot v1.4.2 DID ship a variant plugin API (Variants.properties/currentValues + LibraryVariantComponent.variantProps/setVariantProperty), so penpot#7518 is PARTIALLY addressed — but at the Variant/library granularity, not a per-instance setProperties on a Shape, so a 1:1 instance-property map is lossy → DEGRADE' },
  { method: 'variables.set',     tier: 'host-specific', configField: null,  op: null,          async: true,  hosts: M({ figma: 'map', glaze: 'map', penpot: 'unavailable' }), note: 'penpot plugin surface has NO variables API' },
  { method: 'node.componentProperties', tier: 'host-specific', configField: null, op: null,   async: false, hosts: M({ figma: 'map', glaze: 'map', penpot: 'unavailable' }), note: 'typed BOOLEAN/TEXT/INSTANCE_SWAP component properties (distinct from node.variantProps). figma componentPropertyDefinitions + instance.setProperties map 1:1. glaze has the native typed model (componentPropertyDefs on the set, componentPropertyRefs on children, componentProperties on the instance) — BOOLEAN (CP-C) + TEXT (CP-D) + INSTANCE_SWAP (CP-E) all authorable + resolved end-to-end (per outer-instance value through the render-core override lens: a child hidden, a text node re-laid-out with the override string, a nested instance repointed) → map. penpot plugin surface lacks the typed model entirely (penpot#7518) → unavailable. op:null — the façade get/set is the SDK-consolidation task; this is the honest stance, not yet routable' },
];

export function supportFor(method: string, host: HostId): Support | undefined {
  return CAPABILITIES.find((c) => c.method === method)?.hosts[host];
}

/**
 * The FIRST descriptor whose `configField` (or one of its `configFieldAliases`)
 * equals `field`. When a field is shared across rows (`fills`, split by solidFill +
 * gradientFill), this returns the base capability (solidFill); the runtime
 * classifier resolves the precise one. `effects` is owned by the single
 * `node.dropShadow` row — its one field carries every effect kind, so there is no
 * per-kind classification. Alias matches (e.g. `width` → `node.transform`) are
 * considered only after no primary `configField` matches.
 */
export function descriptorForConfigField(field: string): CapabilityDescriptor | undefined {
  return (
    CAPABILITIES.find((c) => c.configField === field) ??
    CAPABILITIES.find((c) => c.configFieldAliases?.includes(field))
  );
}

export function configFields(): Set<string> {
  const fields = new Set<string>();
  for (const c of CAPABILITIES) {
    if (c.configField !== null) fields.add(c.configField);
    for (const alias of c.configFieldAliases ?? []) fields.add(alias);
  }
  return fields;
}

export function assertRegistryTotal(entries: readonly CapabilityDescriptor[] = CAPABILITIES): void {
  const seen = new Set<string>();
  for (const e of entries) {
    if (seen.has(e.method)) throw new Error(`duplicate capability method: ${e.method}`);
    seen.add(e.method);
    for (const h of HOST_IDS) {
      if (e.hosts[h] === undefined) throw new Error(`capability ${e.method} missing host ${h}`);
    }
    if (e.tier === 'core' && HOST_IDS.some((h) => e.hosts[h] !== 'map')) {
      throw new Error(`Core method ${e.method} must be "map" on all hosts`);
    }
  }
}
