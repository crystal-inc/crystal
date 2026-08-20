import { HOST_IDS, type HostId, type Tier } from '../host';
import type { Operation, ReadableNodeKind } from '../ir/operation';

export type Support = 'map' | 'emulate' | 'degrade' | 'unavailable';

/** Every descriptor-routable operation. */
export type OpKind = Operation['kind'];

export interface AnalyzerCallSelector {
  call: string;
  option: string;
  literals: readonly string[];
  defaultWhenArgumentMissing?: boolean;
}
/** Syntax the analyzer can use to reach a descriptor without a parallel method registry. */
export interface AnalyzerSyntax {
  calls?: readonly string[];
  qualifiedCalls?: readonly string[];
  callSelectors?: readonly AnalyzerCallSelector[];
  writes?: readonly string[];
  reads?: readonly string[];
  config?: readonly string[];
}

export type ReadRouteProbe =
  | 'read.characters'
  | 'read.children'
  | 'read.parent'
  | 'read.bounds'
  | 'read.selection';

export type RuntimeRouteProbe =
  | 'runtime.events'
  | 'runtime.ui'
  | 'runtime.notify'
  | 'runtime.viewport'
  | 'runtime.image'
  | 'runtime.storage'
  | 'runtime.fonts'
  | 'runtime.export.png'
  | 'runtime.export.jpg'
  | 'runtime.export.svg'
  | 'runtime.export.pdf';

export type NonOperationProbe = ReadRouteProbe | RuntimeRouteProbe;

/**
 * The single source of truth for the write surface. Each row carries a
 * capability's audited per-host support plus its explicit route and analyzer
 * syntax. Operation rows also carry create-config metadata:
 *  - `configField` — the create-config field that maps to this capability
 *    (or `null` for capabilities with no create-config field, e.g. raw
 *    operations like remove/reparent or host-specific escape hatches).
 *  - `op` — the `OpKind` this capability emits. Read/runtime/unavailable rows
 *    carry `null` by construction.
 *
 * Flip a capability's per-host support by editing ONE cell here.
 */
interface CapabilityDescriptorBase {
  method: string;
  tier: Tier;
  /** async on universal.* (async-max: async if async on ANY host). */
  async: boolean;
  hosts: Record<HostId, Support>;
  /** Optional target predicate when a node method is intentionally narrower. */
  targetKinds?: readonly ReadableNodeKind[];
  note?: string;
}

export type CapabilityDescriptor =
  | (CapabilityDescriptorBase & {
      route: 'operation';
      configField: string | null;
      configFieldAliases?: readonly string[];
      op: OpKind;
      syntax: AnalyzerSyntax;
    })
  | (CapabilityDescriptorBase & {
      route: 'read';
      configField: null;
      op: null;
      probe: ReadRouteProbe;
      syntax?: AnalyzerSyntax;
    })
  | (CapabilityDescriptorBase & {
      route: 'runtime';
      configField: null;
      op: null;
      probe: RuntimeRouteProbe;
      syntax?: AnalyzerSyntax;
    })
  | (Omit<CapabilityDescriptorBase, 'hosts'> & {
      route: 'unavailable';
      configField: null;
      op: null;
      syntax: AnalyzerSyntax;
      hosts: Record<HostId, 'unavailable'>;
    });

const H = (hosts: Record<HostId, Support>) => hosts;
const U = (hosts: Record<HostId, 'unavailable'>) => hosts;

const DESCRIPTORS = [
  // ---- Core (lossless-common; must be 'map' on all hosts) ----
  { method: 'node.create', route: 'operation', tier: 'core', configField: null, op: 'create', syntax: { calls: ['createRectangle', 'createEllipse', 'createFrame', 'createBoard', 'createText'] }, async: false, hosts: H({ figma: 'map', crystal: 'map', penpot: 'map' }), note: 'rect·ellipse·frame(=board)·text' },
  { method: 'node.create.line', route: 'operation', tier: 'extended', configField: null, op: 'create', syntax: { calls: ['createLine'] }, async: false, hosts: H({ figma: 'map', crystal: 'map', penpot: 'unavailable' }), note: 'Penpot exposes no faithful two-point line primitive' },
  { method: 'node.remove', route: 'operation', tier: 'core', configField: null, op: 'remove', syntax: { calls: ['remove'] }, async: false, hosts: H({ figma: 'map', crystal: 'map', penpot: 'map' }) },
  { method: 'node.reparent', route: 'operation', tier: 'core', configField: null, op: 'place-node', syntax: { calls: ['appendChild', 'insertChild'] }, async: false, hosts: H({ figma: 'map', crystal: 'map', penpot: 'map' }), note: 'one placement primitive for new and existing nodes' },
  { method: 'node.transform', route: 'operation', tier: 'core', configField: 'x', configFieldAliases: ['y', 'width', 'height', 'rotation', 'name'], op: 'set-scalar', syntax: { calls: ['resize'], writes: ['x', 'y', 'width', 'height', 'rotation', 'name'] }, async: false, hosts: H({ figma: 'map', crystal: 'map', penpot: 'map' }), note: 'x,y,width,height,rotation,name' },
  { method: 'node.opacity', route: 'operation', tier: 'core', configField: 'opacity', op: 'set-scalar', syntax: { writes: ['opacity'] }, async: false, hosts: H({ figma: 'map', crystal: 'map', penpot: 'map' }) },
  { method: 'node.visible', route: 'operation', tier: 'core', configField: 'visible', op: 'set-scalar', syntax: { writes: ['visible', 'hidden'] }, async: false, hosts: H({ figma: 'map', crystal: 'map', penpot: 'map' }) },
  { method: 'node.locked', route: 'operation', tier: 'core', configField: 'locked', op: 'set-scalar', syntax: { writes: ['locked', 'blocked'] }, async: false, hosts: H({ figma: 'map', crystal: 'map', penpot: 'map' }) },
  { method: 'node.blendMode', route: 'operation', tier: 'core', configField: 'blendMode', op: 'set-scalar', syntax: { writes: ['blendMode'] }, async: false, hosts: H({ figma: 'map', crystal: 'map', penpot: 'map' }), note: 'neutral lowercase blend vocabulary maps through each host adapter' },
  { method: 'node.cornerRadius', route: 'operation', tier: 'core', configField: 'cornerRadius', op: 'set-corner', syntax: { writes: ['cornerRadius', 'borderRadius'] }, async: false, hosts: H({ figma: 'map', crystal: 'map', penpot: 'map' }), note: 'uniform AND per-corner' },
  // TODO: Add masks after the mask data model and cross-host compositing contract are approved.
  { method: 'node.clipContent', route: 'operation', tier: 'core', configField: 'clipContent', op: 'set-scalar', syntax: { writes: ['clipContent'] }, async: false, hosts: H({ figma: 'map', crystal: 'map', penpot: 'map' }), note: 'frame/board clip toggle' },
  { method: 'node.solidFill', route: 'operation', tier: 'core', configField: 'fills', op: 'set-fills', syntax: { writes: ['fills'], config: ['fills'] }, async: false, hosts: H({ figma: 'map', crystal: 'map', penpot: 'map' }) },
  { method: 'node.dropShadow', route: 'operation', tier: 'core', configField: 'effects', op: 'set-effects', syntax: { writes: ['effects'], config: ['effects'] }, async: false, hosts: H({ figma: 'map', crystal: 'map', penpot: 'map' }), note: 'shared effects operation carries drop/inner shadow and layer/background blur' },
  { method: 'node.innerShadow', route: 'operation', tier: 'core', configField: null, op: 'set-effects', syntax: { writes: ['effects'], config: ['effects'] }, async: false, hosts: H({ figma: 'map', crystal: 'map', penpot: 'map' }), note: 'carried by the shared effects operation' },
  { method: 'node.layerBlur', route: 'operation', tier: 'core', configField: null, op: 'set-effects', syntax: { writes: ['effects'], config: ['effects'] }, async: false, hosts: H({ figma: 'map', crystal: 'map', penpot: 'map' }), note: 'carried by the shared effects operation' },
  { method: 'text.characters', route: 'read', probe: 'read.characters', tier: 'core', configField: null, op: null, syntax: { reads: ['characters'] }, async: true, hosts: H({ figma: 'map', crystal: 'map', penpot: 'map' }), note: 'read-only rich-node text content' },
  { method: 'text.setCharacters', route: 'operation', tier: 'extended', configField: 'characters', op: 'set-text', syntax: { writes: ['characters'], config: ['characters'] }, async: true, hosts: H({ figma: 'degrade', crystal: 'degrade', penpot: 'degrade' }), note: 'explicit full plain-text replacement with structured-text loss' },
  // --- Rich reads (R1) — READ-only substrate (no write op). All three hosts expose
  //     children/parent/a rendered box, so these are lossless-common `map`. ---
  { method: 'node.children', route: 'read', probe: 'read.children', tier: 'core', configField: null, op: null, syntax: { reads: ['children'] }, async: true, hosts: H({ figma: 'map', crystal: 'map', penpot: 'map' }), note: 'rich read — childrenIds traversal' },
  { method: 'node.parent', route: 'read', probe: 'read.parent', tier: 'core', configField: null, op: null, syntax: { reads: ['parent'] }, async: true, hosts: H({ figma: 'map', crystal: 'map', penpot: 'map' }), note: 'rich read — parentId' },
  { method: 'node.renderedBounds', route: 'read', probe: 'read.bounds', tier: 'core', configField: null, op: null, syntax: { reads: ['absoluteBoundingBox', 'bounds'] }, async: true, hosts: H({ figma: 'map', crystal: 'map', penpot: 'map' }), note: 'rich read — rendered bounds' },
  { method: 'selection.read', route: 'read', probe: 'read.selection', tier: 'core', configField: null, op: null, syntax: { reads: ['selection'] }, async: true, hosts: H({ figma: 'map', crystal: 'map', penpot: 'map' }) },
  { method: 'pluginData.set', route: 'operation', tier: 'extended', configField: null, op: 'set-private-plugin-data', syntax: { calls: ['setPluginData'] }, async: false, hosts: H({ figma: 'map', crystal: 'map', penpot: 'map' }), note: 'private scope is injected by the installed plugin identity and never carried in guest payloads' },
  { method: 'pluginData.shared.set', route: 'operation', tier: 'extended', configField: null, op: 'set-shared-plugin-data', syntax: { calls: ['setSharedPluginData'] }, async: false, hosts: H({ figma: 'map', crystal: 'map', penpot: 'map' }), note: 'separately permissioned shared namespace with portable validation' },

  // ---- Extended (emulate/degrade per host) ----
  // `node.gradientFill` shares the `fills` config field with `node.solidFill`
  // (a solid vs gradient paint is classified at runtime). `descriptorForConfigField('fills')`
  // returns the FIRST match (`node.solidFill`) by design — the paint-type
  // classifier picks the precise capability.
  { method: 'node.gradientFill', route: 'operation', tier: 'extended', configField: 'fills', op: 'set-fills', syntax: { writes: ['fills'], config: ['fills'] }, async: false, hosts: H({ figma: 'degrade', crystal: 'map', penpot: 'map' }), note: 'LINEAR neutral gradient fills; radial has its own row below because figma refuses it, and unsupported host cases remain never-silent' },
  // A row of its OWN, and not a cell of `node.gradientFill`, because the two
  // answers differ on figma: a linear gradient maps, a radial one is refused
  // outright by `convert/figma/paint`. Sharing one row forced one word to cover
  // both, and `degrade` was the word chosen — so the registry believed a radial
  // gradient crossed with a loss when in fact it did not cross at all, under a
  // capability name (`node.radialGradientFill`) the registry had never heard of.
  // That refusal poisoned a whole write frame (CRY-171). The name here and the
  // name the converter throws under are now the same string, taken from the
  // shared figma vocabulary, and a test asserts it.
  { method: 'node.radialGradientFill', route: 'operation', tier: 'extended', configField: null, op: 'set-fills', syntax: { writes: ['fills'], config: ['fills'] }, async: false, hosts: H({ figma: 'unavailable', crystal: 'map', penpot: 'map' }), note: 'radial neutral gradient fill through the shared fills operation; figma can neither write one (its gradientTransform is not mapped) nor read one back, so the cell is an audited refusal rather than a degrade' },
  { method: 'node.solidStroke', route: 'operation', tier: 'extended', configField: 'strokes', op: 'set-strokes', syntax: { writes: ['strokes'], config: ['strokes'] }, async: false, hosts: H({ figma: 'map', crystal: 'map', penpot: 'map' }), note: 'solid stroke replacement through the shared stroke operation' },
  { method: 'node.imageFill', route: 'operation', tier: 'extended', configField: null, op: 'set-fills', syntax: { writes: ['fills'], config: ['fills'] }, async: false, hosts: H({ figma: 'map', crystal: 'map', penpot: 'unavailable' }), note: 'canonical image paint through whole-fill replacement; Penpot ImageData cannot be reconstructed from a stable id' },
  { method: 'node.imageAdjust', route: 'operation', tier: 'extended', configField: null, op: 'set-image-properties', syntax: { calls: ['setImageProperties'] }, async: false, hosts: H({ figma: 'map', crystal: 'map', penpot: 'unavailable' }), note: 'dedicated image-node patch; Figma projects it onto the node image paint' },
  { method: 'node.autoLayoutFlex', route: 'operation', tier: 'extended', configField: null, op: 'set-flex-layout', syntax: { calls: ['setFlexLayout', 'addFlexLayout'] }, async: false, hosts: H({ figma: 'degrade', crystal: 'map', penpot: 'degrade' }), note: 'canonical no-wrap flex container; host-only values fail explicitly instead of being approximated. `degrade` on penpot covers WRITING a layout: REMOVING one (a null value) is refused there, a CRY-157 scope decision rather than a platform limit, and the adapter says so' },
  { method: 'node.autoLayoutFlexChild', route: 'operation', tier: 'extended', configField: null, op: 'set-flex-child', syntax: { calls: ['setFlexChild'] }, async: false, hosts: H({ figma: 'degrade', crystal: 'map', penpot: 'degrade' }), note: 'child sizing carries its parent explicitly so primary/cross axes are deterministic' },
  // --- Runtime events (R2) — event subscription hub (no write op). The neutral
  //     intersection crystal can serve maps on all three hosts; the full host kind
  //     sets diverge (see note), so this is `extended`, not lossless-common core. ---
  { method: 'runtime.events', route: 'runtime', probe: 'runtime.events', tier: 'extended', configField: null, op: null, syntax: { calls: ['on', 'once', 'off'] }, async: false, hosts: H({ figma: 'map', crystal: 'map', penpot: 'map' }), note: 'neutral event subscription hub' },
  // --- Runtime UI host (R4) — iframe UI panel + postMessage bridge (no write op).
  //     The neutral PluginUI speaks UNWRAPPED payloads; each façade owns its envelope,
  //     so the plugin-facing shapes diverge (see note) → extended, not core. ---
  { method: 'runtime.ui', route: 'runtime', probe: 'runtime.ui', tier: 'extended', configField: null, op: null, syntax: { calls: ['showUI', 'open', 'postMessage', 'sendMessage'] }, async: false, hosts: H({ figma: 'map', crystal: 'map', penpot: 'map' }), note: 'iframe UI host + postMessage bridge' },
  // --- Runtime side-channels (R5) — notify / viewport / image / clientStorage /
  //     fonts. Each is a neutral capability over a host-injected port (crystal backs
  //     them via the toaster / focusBounds / doc image registry / per-plugin IDB KV
  //     / font loader). Plugin-facing shapes diverge per host, so all `extended`. ---
  { method: 'runtime.notify', route: 'runtime', probe: 'runtime.notify', tier: 'extended', configField: null, op: null, syntax: { calls: ['notify'] }, async: false, hosts: H({ figma: 'map', crystal: 'map', penpot: 'degrade' }), note: 'host-injected notification port' },
  { method: 'runtime.viewport', route: 'runtime', probe: 'runtime.viewport', tier: 'extended', configField: null, op: null, syntax: { calls: ['scrollAndZoomIntoView', 'zoomIntoView'] }, async: false, hosts: H({ figma: 'map', crystal: 'map', penpot: 'map' }), note: 'host-injected viewport port' },
  { method: 'runtime.image', route: 'runtime', probe: 'runtime.image', tier: 'extended', configField: null, op: null, syntax: { calls: ['createImage', 'getImageByHash', 'uploadMediaData'] }, async: true, hosts: H({ figma: 'map', crystal: 'map', penpot: 'degrade' }), note: 'host-injected content-addressed image port' },
  { method: 'runtime.clientStorage', route: 'runtime', probe: 'runtime.storage', tier: 'extended', configField: null, op: null, syntax: { calls: ['getAsync', 'setAsync', 'keysAsync', 'deleteAsync'] }, async: true, hosts: H({ figma: 'map', crystal: 'map', penpot: 'unavailable' }), note: 'host-injected per-plugin storage port' },
  { method: 'runtime.fonts', route: 'runtime', probe: 'runtime.fonts', tier: 'extended', configField: null, op: null, syntax: { calls: ['loadFontAsync', 'listAvailableFontsAsync'], qualifiedCalls: ['penpot.fonts.all'] }, async: true, hosts: H({ figma: 'map', crystal: 'map', penpot: 'degrade' }), note: 'host-injected font port' },
  // --- Runtime EXPORT (D) — figma node.exportAsync / penpot shape.export over the
  //     neutral `exportNode` capability (X1 svg serializer for svg, render-core
  //     for png/jpg/pdf). A ROW PER FORMAT so the per-host cell is honest. Export
  //     is a READ — no create-config field, no write op. ---
  { method: 'node.export.png', route: 'runtime', probe: 'runtime.export.png', tier: 'extended', configField: null, op: null, syntax: { callSelectors: [{ call: 'exportAsync', option: 'format', literals: ['PNG'], defaultWhenArgumentMissing: true }, { call: 'export', option: 'type', literals: ['png'] }] }, async: true, hosts: H({ figma: 'map', crystal: 'map', penpot: 'map' }), note: 'render-core raster export through the neutral export port' },
  { method: 'node.export.jpg', route: 'runtime', probe: 'runtime.export.jpg', tier: 'extended', configField: null, op: null, syntax: { callSelectors: [{ call: 'exportAsync', option: 'format', literals: ['JPG'] }, { call: 'export', option: 'type', literals: ['jpeg'] }] }, async: true, hosts: H({ figma: 'map', crystal: 'map', penpot: 'map' }), note: 'render-core raster export through the neutral export port' },
  { method: 'node.export.svg', route: 'runtime', probe: 'runtime.export.svg', tier: 'extended', configField: null, op: null, syntax: { callSelectors: [{ call: 'exportAsync', option: 'format', literals: ['SVG', 'SVG_STRING'] }, { call: 'export', option: 'type', literals: ['svg'] }] }, async: true, hosts: H({ figma: 'map', crystal: 'map', penpot: 'map' }), note: 'serializer export through the neutral export port' },
  { method: 'node.export.pdf', route: 'runtime', probe: 'runtime.export.pdf', tier: 'extended', configField: null, op: null, syntax: { callSelectors: [{ call: 'exportAsync', option: 'format', literals: ['PDF'] }, { call: 'export', option: 'type', literals: ['pdf'] }] }, async: true, hosts: H({ figma: 'map', crystal: 'map', penpot: 'map' }), targetKinds: ['slice'], note: 'Slice document-region PDF export through the neutral export port; ordinary node PDF remains unavailable' },
  { method: 'node.strokeDash', route: 'operation', tier: 'extended', configField: null, op: 'set-strokes', syntax: { writes: ['strokes'], config: ['strokes'] }, async: false, hosts: H({ figma: 'map', crystal: 'map', penpot: 'degrade' }), note: 'carried by the shared stroke replacement operation' },
  { method: 'node.perSideStroke', route: 'operation', tier: 'extended', configField: null, op: 'set-strokes', syntax: { writes: ['strokes'], config: ['strokes'] }, async: false, hosts: H({ figma: 'map', crystal: 'map', penpot: 'degrade' }), note: 'per-side stroke width via the shared stroke replacement operation; figma strokeTop/Right/Bottom/LeftWeight + crystal per-side weight map, penpot has one strokeWidth so it collapses to the max side with a loud degrade' },
  { method: 'node.group', route: 'operation', tier: 'core', configField: null, op: 'group', syntax: { calls: ['group'] }, async: false, hosts: H({ figma: 'map', crystal: 'map', penpot: 'map' }) },
  { method: 'node.ungroup', route: 'operation', tier: 'core', configField: null, op: 'ungroup', syntax: { calls: ['ungroup'] }, async: false, hosts: H({ figma: 'map', crystal: 'map', penpot: 'map' }) },

  // ---- Host-specific (raw only) ----
  { method: 'node.constraints', route: 'operation', tier: 'host-specific', configField: 'constraints', op: 'set-constraints', syntax: { writes: ['constraints', 'constraintsHorizontal', 'constraintsVertical'] }, async: false, hosts: H({ figma: 'map', crystal: 'map', penpot: 'map' }), note: 'neutral per-axis constraints map losslessly' },
  // TODO: Add boolean operations after the live-versus-destructive node model is approved.
  { method: 'node.booleanOp', route: 'unavailable', tier: 'host-specific', configField: null, op: null, syntax: { calls: ['booleanOp'] }, async: false, hosts: U({ figma: 'unavailable', crystal: 'unavailable', penpot: 'unavailable' }) },
  // TODO: Add masking after the cross-host compositing contract is approved (see the
  // `node.clipContent` neighbour, which is the only clipping this SDK models today).
  // DECLARED so it can be REFUSED. A mask is a `RECTANGLE` like any other, so a
  // reader that does not model the flag carries the shape and loses the masking
  // without a word — the node looks right and the document is wrong. Declaring a
  // capability unavailable builds nothing; it is how the boundary gets stated at
  // all, and it is what turns an incidental absence into an audited refusal a
  // reader can quote back to the user.
  { method: 'node.isMask', route: 'unavailable', tier: 'host-specific', configField: null, op: null, syntax: { writes: ['isMask'] }, async: false, hosts: U({ figma: 'unavailable', crystal: 'unavailable', penpot: 'unavailable' }), note: 'crystal has no mask model, so a masked node has no faithful neutral target on any host' },
  { method: 'node.autoLayoutGrid', route: 'operation', tier: 'host-specific', configField: 'layoutGrids', op: 'set-layout-grids', syntax: { calls: ['addGridLayout'], writes: ['layoutGrids', 'guides'] }, async: false, hosts: H({ figma: 'map', crystal: 'map', penpot: 'map' }), note: 'layout-grid overlay, not CSS-grid auto-layout' },
  { method: 'node.variantProps', route: 'operation', tier: 'host-specific', configField: null, op: 'set-component-property', syntax: { calls: ['setProperties', 'setVariantProperty'], reads: ['variantProperties'] }, async: false, hosts: H({ figma: 'map', crystal: 'map', penpot: 'unavailable' }), note: 'variant-axis values route through set-component-property; Penpot has no per-instance setter' },
  { method: 'variables.createSet', route: 'operation', tier: 'host-specific', configField: null, op: 'create-variable-set', syntax: { calls: ['createVariableSet'] }, async: true, hosts: H({ figma: 'map', crystal: 'map', penpot: 'map' }), note: 'creation-only common slice; host allocates the persistent set identity' },
  { method: 'variables.set', route: 'operation', tier: 'host-specific', configField: null, op: 'create-variable', syntax: { calls: ['createVariable'] }, async: true, hosts: H({ figma: 'map', crystal: 'map', penpot: 'map' }), note: 'creates a finite number or CSS-hex color in a set created earlier in the same action' },
  { method: 'node.componentProperties', route: 'operation', tier: 'host-specific', configField: null, op: 'set-component-property', syntax: { calls: ['setProperties'], reads: ['componentProperties'] }, async: false, hosts: H({ figma: 'map', crystal: 'map', penpot: 'unavailable' }), note: 'typed component properties route through set-component-property' },
  // ---- The component system: making one, grouping them, instancing one ----
  //
  // Three rows and not one, because they are three different calls taking three
  // different inputs on every host that has them: a component is created, a set
  // is made BY COMBINING components that already exist, and an instance is made
  // FROM a component. Penpot's plugin API exposes no component model at all, so
  // all three refuse there — declared rather than merely absent, so a reader can
  // quote the refusal back to a user.
  { method: 'node.create.component', route: 'operation', tier: 'host-specific', configField: null, op: 'create-component', syntax: { calls: ['createComponent'] }, async: false, hosts: H({ figma: 'map', crystal: 'map', penpot: 'unavailable' }), note: 'figma createComponent; crystal materializes a frame that BECOMES a variant when its set is made, since crystal has no component outside a set' },
  { method: 'node.create.componentSet', route: 'operation', tier: 'host-specific', configField: null, op: 'create-component-set', syntax: { calls: ['combineAsVariants', 'createComponentSet'] }, async: false, hosts: H({ figma: 'map', crystal: 'map', penpot: 'unavailable' }), note: 'figma combineAsVariants; crystal createComponent over the nodes being combined' },
  { method: 'node.create.instance', route: 'operation', tier: 'host-specific', configField: null, op: 'create-instance', syntax: { calls: ['createInstance'] }, async: false, hosts: H({ figma: 'map', crystal: 'map', penpot: 'unavailable' }), note: 'figma component.createInstance; crystal createInstance against the variant and its set' },
  // TODO: Add instance rebinding once BOTH hosts can express it. figma has
  // `swapComponent`; crystal has no operation that repoints an existing instance
  // at a different component, so there is no faithful neutral target and the
  // neutral SDK models none. DECLARED so a reader can say "changing which
  // component an instance points at does not cross" instead of quietly leaving
  // the two documents disagreeing about it for ever.
  { method: 'node.instanceSwap', route: 'unavailable', tier: 'host-specific', configField: null, op: null, syntax: { calls: ['swapComponent'] }, async: false, hosts: U({ figma: 'unavailable', crystal: 'unavailable', penpot: 'unavailable' }), note: 'crystal cannot repoint an existing instance, so an instance swap has no faithful neutral target on any host' },
  // TODO: Add per-layer instance overrides once there is a neutral model for a
  // route from an instance root to one layer inside it. figma exposes overrides
  // only as the sublayer nodes themselves; crystal carries an explicit
  // `instanceOverrides` layer-path model. Neither reads as the other, and a
  // reader that carried an instance without its overrides would put the
  // component's defaults on the other canvas and say nothing — so the refusal is
  // declared, and named to the user, rather than left to be discovered.
  // TODO: Add component-property DEFINITION authoring once there is a neutral
  // operation for it. figma has `addComponentProperty` / `editComponentProperty`
  // on a component, and crystal has the same pair, but the neutral SDK models
  // neither — so a definition's default and its options have no way to cross.
  // DECLARED so a pairing can say that once, rather than leaving a designer to
  // find that a property arrived with an empty default nobody chose.
  { method: 'node.componentPropertyDefs', route: 'unavailable', tier: 'host-specific', configField: null, op: null, syntax: { calls: ['addComponentProperty', 'editComponentProperty'], reads: ['componentPropertyDefinitions'] }, async: false, hosts: U({ figma: 'unavailable', crystal: 'unavailable', penpot: 'unavailable' }), note: 'the neutral SDK has no operation that authors a component-property definition, so a definition itself has no faithful target on any host' },
  { method: 'node.instanceOverrides', route: 'unavailable', tier: 'host-specific', configField: null, op: null, syntax: { reads: ['overrides'] }, async: false, hosts: U({ figma: 'unavailable', crystal: 'unavailable', penpot: 'unavailable' }), note: 'the two hosts model a per-layer override so differently that there is no neutral route from an instance root to a layer inside it' },
  // TODO: Add per-paint visibility once the neutral `Paint` models it. figma
  // and crystal both carry a `visible` flag on each fill and stroke; the neutral
  // paint does not, so a hidden fill READS as a visible one and compares equal
  // to it. DECLARED so a pairing can say that out loud rather than leaving a
  // designer to find that hiding a fill did not cross — and so that a writer
  // knows it is holding a value it was never told, which is why the workspace
  // port preserves the flag it already has instead of asserting `true`.
  // NO analyzer syntax, and that is the honest entry rather than an omission.
  // The lost value is a field on a PAINT (`fill.visible`), and the neutral
  // surface has no spelling that reaches one — which is the whole reason this
  // row is unavailable. Claiming `writes: ['fills']` would index every `.fills =`
  // assignment to a method blocked on every host, so `uplug check --strict`
  // would refuse plugins that set a fill perfectly well; claiming
  // `writes: ['visible']` would collide with `node.visible` and refuse every
  // node-level hide. A declaration with nothing to analyze says so.
  { method: 'node.paintVisible', route: 'unavailable', tier: 'host-specific', configField: null, op: null, syntax: {}, async: false, hosts: U({ figma: 'unavailable', crystal: 'unavailable', penpot: 'unavailable' }), note: 'the neutral Paint has no visibility flag, so a per-paint hide has no faithful neutral target on any host' },
  // TODO: Add shared styles once there is a neutral model for one. A node bound
  // to a shared fill / text / effect style carries the STYLE's identity, not a
  // copy of its values, and the neutral SDK models no style at all — so the
  // binding has nowhere to go and a node arrives on the other side with the
  // right colour and no link back to the thing that decides it. Editing the
  // style then changes one document and not the other, which is the silent
  // divergence this registry exists to make impossible.
  // DECLARED rather than merely absent, like `node.isMask` and
  // `node.paintVisible` beside it: an audited refusal is a sentence a pairing
  // can show, and an absence is not. It is also the honest place for it —
  // CRY-157 puts styles out of scope with variables, so this row records the
  // decision instead of leaving the next reader to rediscover it.
  // NO analyzer syntax, for the same reason `node.paintVisible` has none: the
  // lost value is a `fillStyleId` / `textStyleId` handle that the neutral
  // surface has no spelling for at all, and claiming `writes: ['fills']` would
  // refuse every plugin that sets a fill perfectly well.
  { method: 'node.styleBinding', route: 'unavailable', tier: 'host-specific', configField: null, op: null, syntax: {}, async: false, hosts: U({ figma: 'unavailable', crystal: 'unavailable', penpot: 'unavailable' }), note: 'the neutral SDK models no shared style, so a node\'s binding to one has no faithful target on any host; its VALUES still cross as ordinary fills, strokes and effects' },
] satisfies readonly CapabilityDescriptor[];

export const CAPABILITIES: readonly CapabilityDescriptor[] = DESCRIPTORS;

export function supportFor(method: string, host: HostId): Support | undefined {
  return CAPABILITIES.find((c) => c.method === method)?.hosts[host];
}

export function targetKindsFor(
  method: string,
): readonly ReadableNodeKind[] | undefined {
  return CAPABILITIES.find((capability) => capability.method === method)
    ?.targetKinds;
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
    CAPABILITIES.find((c) => c.route === 'operation' && c.configFieldAliases?.includes(field))
  );
}

export function configFields(): Set<string> {
  const fields = new Set<string>();
  for (const c of CAPABILITIES) {
    if (c.configField !== null) fields.add(c.configField);
    if (c.route === 'operation') {
      for (const alias of c.configFieldAliases ?? []) fields.add(alias);
    }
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
    if (e.route === 'unavailable' && HOST_IDS.some((h) => e.hosts[h] !== 'unavailable')) {
      throw new Error(`Unavailable method ${e.method} must be "unavailable" on all hosts`);
    }
    if (e.route === 'operation' && Object.values(e.syntax).every((names) => names?.length === 0)) {
      throw new Error(`Operation method ${e.method} must have analyzer syntax`);
    }
  }
}
