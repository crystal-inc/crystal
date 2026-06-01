import type { CaptureWarning, WebImportAsset, WebImportLayerNode, WebImportLayerTree } from '@repo/api-contracts'

/**
 * Anti-corruption boundary: turn `@builder.io/html-to-figma`'s raw flat output into OUR
 * `WebImportLayerTree` contract. PURE — no IO, no framework.
 *
 * This is the adapter side, so it MAY reference the third-party output SHAPE locally. Our own
 * identifiers stay neutral; the literal third-party type names are only used as comments here.
 *
 * The library returns a FLAT array of absolutely-positioned siblings (no nesting). Element [0]
 * is a synthetic root frame sized to the page.
 *
 * STRATEGY — reconstruct nesting by geometric containment (`resolveParents` below):
 *   - root  = mapped from flatNodes[0] (the synthetic frame), rect kept as-is.
 *   - every other node is parented under its TIGHTEST geometric container (a frame / non-image
 *     rectangle that encloses ≥90% of it), falling back to the root; coordinates are made relative
 *     to that resolved parent. A node that gains children is promoted from rect → frame.
 *   - containment is a heuristic (an absolutely-positioned overlap can mis-parent), but it
 *     recovers the page's real grouping far better than a flat pile of siblings.
 */

export interface NormalizeResult {
  layerTree: WebImportLayerTree
  warnings: CaptureWarning[]
}

// --- Local mirror of the raw library output shape (the only place we name it) ---------------

interface RawColor {
  r: number
  g: number
  b: number
}

interface RawSolidFill {
  type: 'SOLID'
  color?: RawColor
  opacity?: number
}

interface RawImageFill {
  type: 'IMAGE'
  url?: string
  scaleMode?: string
  imageHash?: unknown
}

type RawFill = RawSolidFill | RawImageFill | { type?: string; [k: string]: unknown }

interface RawEffect {
  type?: string
  color?: { r?: number; g?: number; b?: number; a?: number }
  radius?: number
  spread?: number
  offset?: { x?: number; y?: number }
  visible?: boolean
}

interface RawDimension {
  unit?: string
  value?: number
}

interface RawNode {
  type?: string
  name?: string
  x?: number
  y?: number
  width?: number
  height?: number
  opacity?: number
  fills?: RawFill[]
  strokes?: RawFill[]
  strokeWeight?: number
  effects?: RawEffect[]
  characters?: string
  fontSize?: number
  fontFamily?: string
  lineHeight?: RawDimension
  letterSpacing?: RawDimension
  textAlignHorizontal?: string
  textCase?: string
  textDecoration?: string
  /** For a `type: 'SVG'` node, the library carries the element's serialized markup here. */
  svg?: string
  /** FRAME nodes only: the extractor sets this from the element's CSS `overflow` (≠ visible). */
  clipsContent?: boolean
  topLeftRadius?: number
  topRightRadius?: number
  bottomRightRadius?: number
  bottomLeftRadius?: number
}

type Color = { r: number; g: number; b: number; a: number }
const BLACK: Color = { r: 0, g: 0, b: 0, a: 1 }

// --- helpers -------------------------------------------------------------------------------

function num(value: unknown, fallback = 0): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback
}

/** Opacity/alpha must be 0..1 (schema-enforced) — the library can emit values outside that range. */
function clampOpacity(value: unknown): number {
  return Math.min(1, Math.max(0, num(value, 1)))
}

function asRawNode(value: unknown): RawNode {
  return typeof value === 'object' && value !== null ? (value as RawNode) : {}
}

function toColor(raw: RawColor | undefined, opacity: number | undefined): Color {
  if (!raw) return BLACK
  return { r: num(raw.r), g: num(raw.g), b: num(raw.b), a: clampOpacity(opacity) }
}

type ContractFill = { type: 'solid'; color: Color } | { type: 'image'; assetId: string }
type ContractStroke = { color: Color; weight: number }
type ContractEffect = {
  type: 'drop-shadow' | 'inner-shadow'
  color: Color
  offset: { x: number; y: number }
  blur: number
  spread: number
}
type ContractCornerRadius = number | [number, number, number, number]
type ContractTextDimension = { unit: 'px' | 'percent'; value: number }

/** Per-corner radius collapses to a single value when all four match, else a 4-tuple. */
function mapCornerRadius(node: RawNode): ContractCornerRadius {
  const tl = Math.max(0, num(node.topLeftRadius))
  const tr = Math.max(0, num(node.topRightRadius))
  const br = Math.max(0, num(node.bottomRightRadius))
  const bl = Math.max(0, num(node.bottomLeftRadius))
  if (tl === tr && tr === br && br === bl) return tl
  return [tl, tr, br, bl]
}

/** Borders. The library emits Figma-shaped SOLID strokes + a single `strokeWeight`. */
function mapStrokes(node: RawNode): ContractStroke[] {
  const weight = num(node.strokeWeight, 1)
  const strokes: ContractStroke[] = []
  for (const s of node.strokes ?? []) {
    if (s?.type === 'SOLID') {
      const solid = s as RawSolidFill
      strokes.push({ color: toColor(solid.color, solid.opacity), weight })
    }
    // non-solid strokes (gradient borders) aren't modeled — dropped.
  }
  return strokes
}

/** Shadows. DROP_SHADOW / INNER_SHADOW map through; blur effects aren't modeled yet. */
function mapEffects(node: RawNode): ContractEffect[] {
  const effects: ContractEffect[] = []
  for (const e of node.effects ?? []) {
    if (e?.visible === false) continue
    const type = e?.type === 'DROP_SHADOW' ? 'drop-shadow' : e?.type === 'INNER_SHADOW' ? 'inner-shadow' : null
    if (!type) continue
    const c = e.color
    effects.push({
      type,
      color: c ? { r: num(c.r), g: num(c.g), b: num(c.b), a: clampOpacity(c.a) } : BLACK,
      offset: { x: num(e.offset?.x), y: num(e.offset?.y) },
      blur: Math.max(0, num(e.radius)),
      spread: num(e.spread),
    })
  }
  return effects
}

/** `{ unit: 'PIXELS'|'PERCENT', value }` → our `{ unit: 'px'|'percent', value }`; AUTO → undefined. */
function mapTextDimension(raw: RawDimension | undefined): ContractTextDimension | undefined {
  if (!raw || typeof raw.value !== 'number' || !Number.isFinite(raw.value)) return undefined
  if (raw.unit === 'PIXELS') return { unit: 'px', value: raw.value }
  if (raw.unit === 'PERCENT') return { unit: 'percent', value: raw.value }
  return undefined
}

function mapTextAlign(raw: string | undefined): 'left' | 'center' | 'right' | 'justify' | undefined {
  switch (raw) {
    case 'LEFT': return 'left'
    case 'CENTER': return 'center'
    case 'RIGHT': return 'right'
    case 'JUSTIFIED': return 'justify'
    default: return undefined
  }
}

function mapTextCase(raw: string | undefined): 'upper' | 'lower' | 'title' | 'small-caps' | undefined {
  switch (raw) {
    case 'UPPER': return 'upper'
    case 'LOWER': return 'lower'
    case 'TITLE': return 'title'
    case 'SMALL_CAPS': return 'small-caps'
    default: return undefined
  }
}

function mapTextDecoration(raw: string | undefined): 'underline' | 'strike' | undefined {
  switch (raw) {
    case 'UNDERLINE': return 'underline'
    case 'STRIKETHROUGH': return 'strike'
    default: return undefined
  }
}

function findImageFill(node: RawNode): RawImageFill | undefined {
  return node.fills?.find((f): f is RawImageFill => f?.type === 'IMAGE')
}

function findSolidFill(node: RawNode): RawSolidFill | undefined {
  return node.fills?.find((f): f is RawSolidFill => f?.type === 'SOLID')
}

/**
 * The library names a node only when the element carries a real `name`; otherwise it uses the
 * node TYPE (and it sets `'IMAGE'` on image rects). Those are vendor placeholders, not
 * design-layer names — drop them (→ empty) so the engine's friendly default ('Frame', 'Text', …)
 * applies on the client. A real authored name (an id/aria-label/etc.) is kept.
 */
const VENDOR_PLACEHOLDER_NAMES = new Set(['FRAME', 'RECTANGLE', 'TEXT', 'SVG', 'IMAGE'])
function displayNameFor(node: RawNode): string {
  const raw = node.name
  return !raw || VENDOR_PLACEHOLDER_NAMES.has(raw) ? '' : raw
}

// --- hierarchy reconstruction (geometric containment) --------------------------------------

interface AbsRect { x: number; y: number; width: number; height: number }

interface Item {
  raw: RawNode
  index: number
  rect: AbsRect          // absolute page coords (root-relative offset applied at build time)
  area: number
  container: boolean     // can hold children (a FRAME, or a non-image RECTANGLE)
}

/** A node counts as "inside" a candidate when at least this fraction of its area is enclosed. */
const CONTAINMENT_RATIO = 0.9

/**
 * A CLIPPING container (clipsContent) only adopts a child it (almost) fully
 * encloses — otherwise its clip would HIDE the overhang, masking away content the
 * page showed. A child that spills out of a clipping frame bubbles up to a
 * non-clipping ancestor instead, so imported content is never hidden by a clip it
 * didn't really sit inside. Non-clipping containers keep the looser
 * CONTAINMENT_RATIO (no clip → an overhang just shows, nothing to hide).
 */
const CLIP_CONTAINMENT_RATIO = 0.995

/** Only a FRAME or a non-image RECTANGLE can hold children — text / svg / image are leaves. */
function isContainerEligible(raw: RawNode): boolean {
  if (raw.type === 'FRAME') return true
  if (raw.type === 'RECTANGLE') {
    const isImage = raw.name === 'IMAGE' || (raw.fills?.some((f) => f?.type === 'IMAGE') ?? false)
    return !isImage
  }
  return false
}

/** Fraction of `inner` enclosed by `outer` (0..1); zero-area inner falls back to center containment. */
function containmentRatio(inner: AbsRect, outer: AbsRect): number {
  const innerArea = Math.max(0, inner.width) * Math.max(0, inner.height)
  if (innerArea <= 0) {
    const cx = inner.x + inner.width / 2
    const cy = inner.y + inner.height / 2
    const inside = cx >= outer.x && cx <= outer.x + outer.width && cy >= outer.y && cy <= outer.y + outer.height
    return inside ? 1 : 0
  }
  const ix = Math.max(0, Math.min(inner.x + inner.width, outer.x + outer.width) - Math.max(inner.x, outer.x))
  const iy = Math.max(0, Math.min(inner.y + inner.height, outer.y + outer.height) - Math.max(inner.y, outer.y))
  return (ix * iy) / innerArea
}

/**
 * `a` sits strictly "above" `b` in the nesting order: a larger box, or — for two equal-size boxes
 * (a wrapper exactly the size of its single child) — the one emitted earlier, since the extractor
 * lists nodes in DOM order (ancestors first). A strict order ⇒ the parent search can't cycle.
 */
function isAbove(a: Item, b: Item): boolean {
  return a.area !== b.area ? a.area > b.area : a.index < b.index
}

/** Index (into `items`) of each item's tightest containing parent, or -1 when it belongs at root. */
function resolveParents(items: Item[]): number[] {
  return items.map((child, ci) => {
    let parent = -1
    let parentArea = Infinity
    let parentIndex = -1
    for (let pi = 0; pi < items.length; pi++) {
      if (pi === ci) continue
      const cand = items[pi]!
      if (!cand.container || !isAbove(cand, child)) continue
      // A clipping container must (almost) fully enclose the child, or its clip
      // would hide the overhang — so the child bubbles past it to a parent that
      // won't mask it. Non-clipping containers stay lenient.
      const threshold = cand.raw.clipsContent ? CLIP_CONTAINMENT_RATIO : CONTAINMENT_RATIO
      if (containmentRatio(child.rect, cand.rect) < threshold) continue
      // Tightest container = smallest area; for equal-area nested wrappers the closest
      // ancestor is the one emitted latest (largest index).
      if (cand.area < parentArea || (cand.area === parentArea && cand.index > parentIndex)) {
        parent = pi
        parentArea = cand.area
        parentIndex = cand.index
      }
    }
    return parent
  })
}

// --- text style recovery (weight / italic the extractor drops) -----------------------------

/** A leaf text element's computed weight/style + its page-space rect (from the capture adapter). */
export interface CapturedTextStyle {
  x: number
  y: number
  width: number
  height: number
  fontWeight: number
  italic: boolean
}

/**
 * Match a captured text node to its source element's computed style: the SMALLEST text element
 * whose rect encloses the node's centre (so an inline `<strong>` beats its containing paragraph).
 * Returns undefined when nothing encloses it (style falls back to the schema defaults).
 */
function matchTextStyle(rect: AbsRect, styles: readonly CapturedTextStyle[]): CapturedTextStyle | undefined {
  const cx = rect.x + rect.width / 2
  const cy = rect.y + rect.height / 2
  let best: CapturedTextStyle | undefined
  let bestArea = Infinity
  for (const s of styles) {
    if (cx < s.x || cx > s.x + s.width || cy < s.y || cy > s.y + s.height) continue
    const area = Math.max(0, s.width) * Math.max(0, s.height)
    if (area < bestArea) {
      bestArea = area
      best = s
    }
  }
  return best
}

// --- paint order (REAL CSS paint order, captured via elementsFromPoint) --------------------

/**
 * One element's page-space rect + its global PAINT rank (lower = painted first = behind).
 * Produced by the capture adapter, which reads the browser's true front-to-back order
 * (`elementsFromPoint`) — so stacking contexts, `position`, `z-index` and blend modes are
 * already resolved by the engine that knows them. The extractor itself emits DOM order,
 * which is NOT paint order (a background that sits later in the DOM can paint behind).
 */
export interface CapturedPaintRank {
  x: number
  y: number
  width: number
  height: number
  rank: number
}

/** Rounded `x,y,w,h` key — both sides round identically since they read the same layout. */
function paintRectKey(x: number, y: number, width: number, height: number): string {
  return `${Math.round(x)},${Math.round(y)},${Math.round(width)},${Math.round(height)}`
}

// --- normalization -------------------------------------------------------------------------

export function normalizeLayerTree(
  flatNodes: unknown[],
  assets: WebImportAsset[],
  textStyles: readonly CapturedTextStyle[] = [],
  paintRanks: readonly CapturedPaintRank[] = [],
): NormalizeResult {
  const warnings: CaptureWarning[] = []
  const assetIds = new Set(assets.map((a) => a.id))

  const rawRoot = asRawNode(flatNodes[0])
  const rootRect: AbsRect = {
    x: num(rawRoot.x),
    y: num(rawRoot.y),
    width: num(rawRoot.width),
    height: num(rawRoot.height),
  }

  // Build intermediates (absolute coords), reconstruct nesting by containment, then materialize
  // each node with coordinates relative to its resolved parent. A childless leaf stays its kind;
  // a RECTANGLE that gains children is promoted to a frame (see mapNode).
  const items: Item[] = []
  for (let i = 1; i < flatNodes.length; i++) {
    const raw = asRawNode(flatNodes[i])
    const rect: AbsRect = { x: num(raw.x), y: num(raw.y), width: num(raw.width), height: num(raw.height) }
    items.push({ raw, index: i, rect, area: Math.max(0, rect.width) * Math.max(0, rect.height), container: isContainerEligible(raw) })
  }

  const parents = resolveParents(items)
  const childIndices: number[][] = items.map(() => [])
  const topLevel: number[] = []
  items.forEach((_, i) => {
    const p = parents[i]!
    if (p < 0) topLevel.push(i)
    else childIndices[p]!.push(i)
  })

  // Reorder every sibling list by the captured PAINT rank (back-to-front), so a node that
  // sits later in the DOM but paints BEHIND (a background gradient, a negative-z layer) lands
  // first and the renderer (which paints in sibling order) draws content over it. An item whose
  // exact rect isn't in the paint map — the extractor's inline aggregate-rect, or a filtered
  // element — inherits the previous DOM element's rank, so it keeps its DOM position locally.
  // Empty paintRanks (e.g. tests, pre-paint payloads) → every item resolves to rank 0 → the sort
  // collapses to the original DOM order, so this is a no-op without capture data.
  const rankByRect = new Map<string, number>()
  for (const p of paintRanks) {
    const k = paintRectKey(p.x, p.y, p.width, p.height)
    if (!rankByRect.has(k)) rankByRect.set(k, p.rank)
  }
  const paintRankOf: number[] = new Array(items.length)
  let inheritedRank = 0
  for (let i = 0; i < items.length; i++) {
    const r = items[i]!.rect
    const matched = rankByRect.get(paintRectKey(r.x, r.y, r.width, r.height))
    if (matched !== undefined) inheritedRank = matched
    paintRankOf[i] = matched ?? inheritedRank
  }
  const sortByPaint = (list: number[]): void => {
    list.sort((a, b) => paintRankOf[a]! - paintRankOf[b]! || items[a]!.index - items[b]!.index)
  }
  for (const list of childIndices) sortByPaint(list)
  sortByPaint(topLevel)

  const build = (i: number, parentRect: AbsRect): WebImportLayerNode => {
    const item = items[i]!
    const children = childIndices[i]!.map((ci) => build(ci, item.rect))
    const textStyle = item.raw.type === 'TEXT' ? matchTextStyle(item.rect, textStyles) : undefined
    return mapNode(item.raw, parentRect, assetIds, warnings, children, textStyle)
  }
  const children = topLevel.map((i) => build(i, rootRect))

  const root: WebImportLayerNode = {
    kind: 'frame',
    name: rawRoot.name ?? 'root',
    rect: { ...rootRect },
    opacity: clampOpacity(rawRoot.opacity),
    fills: [],
    strokes: [],
    effects: [],
    cornerRadius: 0,
    // The page root ALWAYS clips to its bounds (the viewport box). Nothing on a web
    // page is visible beyond it, so off-page content — a hero gradient that escaped
    // its real overflow:hidden section, off-screen marquees — is bounded here instead
    // of spilling across the canvas. The clip guard (CLIP_CONTAINMENT_RATIO) bubbles
    // such overflow UP to this root, so it lands "where it fits" — the same thing the
    // engine's drag-reparent does during later editing. clipContent stays a normal,
    // reversible frame property, so a user can turn it off per frame.
    clipsContent: true,
    children,
  }

  return { layerTree: { root, assets }, warnings }
}

function mapNode(
  node: RawNode,
  parentRect: AbsRect,
  assetIds: Set<string>,
  warnings: CaptureWarning[],
  children: WebImportLayerNode[],
  textStyle?: CapturedTextStyle,
): WebImportLayerNode {
  // `name` is the diagnostic label (warnings / paths); the node's DISPLAY name drops vendor
  // placeholders so the engine's friendly default name applies for unnamed elements.
  const name = node.name ?? node.type ?? 'node'
  const rect = {
    x: num(node.x) - parentRect.x, // coordinates relative to the resolved parent
    y: num(node.y) - parentRect.y,
    width: num(node.width),
    height: num(node.height),
  }
  const opacity = clampOpacity(node.opacity)
  const base = {
    name: displayNameFor(node),
    rect,
    opacity,
    cornerRadius: mapCornerRadius(node),
    strokes: mapStrokes(node),
    effects: mapEffects(node),
    // Carried through for frames (the extractor sets it from CSS `overflow`);
    // undefined on leaf raws — the converter treats undefined as "don't clip".
    clipsContent: node.clipsContent,
  }

  const type = node.type

  // An image-bearing rectangle: name === 'IMAGE' OR it carries an IMAGE fill.
  const imageFill = findImageFill(node)
  const isImage = type === 'RECTANGLE' && (node.name === 'IMAGE' || imageFill !== undefined)

  if (isImage) {
    const url = imageFill?.url
    if (url && assetIds.has(url)) {
      return { ...base, kind: 'image', assetId: url, fills: [] }
    }
    // Asset missing (or no url) — never silently drop: warn and fall back to a plain rect.
    warnings.push({
      code: 'EXTRACTOR_PARTIAL',
      severity: 'warning',
      message: `image asset missing for ${url ?? '<unknown url>'}`,
      path: [name],
    })
    return { ...base, kind: 'rect', fills: [] }
  }

  if (type === 'TEXT') {
    const solid = findSolidFill(node)
    return {
      ...base,
      kind: 'text',
      fills: [],
      text: {
        characters: node.characters ?? '',
        fontSize: num(node.fontSize, 16),
        fontFamily: node.fontFamily ?? '',
        color: toColor(solid?.color, solid?.opacity),
        lineHeight: mapTextDimension(node.lineHeight),
        letterSpacing: mapTextDimension(node.letterSpacing),
        textAlign: mapTextAlign(node.textAlignHorizontal),
        textCase: mapTextCase(node.textCase),
        textDecoration: mapTextDecoration(node.textDecoration),
        // Weight + italic come from the supplementary computed-style pass (the extractor drops
        // them). Omit a redundant 400 / normal so the engine's defaults apply.
        fontWeight: textStyle && textStyle.fontWeight !== 400 ? textStyle.fontWeight : undefined,
        fontStyle: textStyle?.italic ? 'italic' : undefined,
      },
    }
  }

  if (type === 'FRAME') {
    return { ...base, kind: 'frame', fills: mapFills(node, assetIds, warnings, name), children }
  }

  if (type === 'RECTANGLE') {
    const fills = mapFills(node, assetIds, warnings, name)
    // A rectangle that gained children (a styled <div> wrapping content) becomes a frame so it
    // can hold them; its fill / stroke / shadow / corners ride along on `base`.
    if (children.length > 0) return { ...base, kind: 'frame', fills, children }
    return { ...base, kind: 'rect', fills }
  }

  if (type === 'SVG') {
    // The library serializes the `<svg>` element's markup onto `node.svg`. Carry
    // it through verbatim as a `kind: 'svg'` node — the web client decodes it to
    // editable vector geometry (the engine's SVG importer). No warning: SVG is a
    // first-class supported kind, not a fidelity loss.
    const markup = typeof node.svg === 'string' ? node.svg : ''
    if (markup) {
      return { ...base, kind: 'svg', svg: markup, fills: [] }
    }
    // SVG node with no markup — nothing to decode; fall back to a plain rect + warn.
    warnings.push({
      code: 'EXTRACTOR_PARTIAL',
      severity: 'warning',
      message: `svg markup missing for ${name}`,
      path: [name],
    })
    return { ...base, kind: 'rect', fills: [] }
  }

  // Unknown/other type → fall back to rect, and warn (never silent).
  warnings.push({
    code: 'UNSUPPORTED_NODE',
    severity: 'warning',
    message: `unsupported node type ${type ?? '<none>'} -> rect`,
    path: [name],
  })
  const fills = mapFills(node, assetIds, warnings, name)
  if (children.length > 0) return { ...base, kind: 'frame', fills, children }
  return { ...base, kind: 'rect', fills }
}

/**
 * Map a node's fills to our contract. SOLID -> solid; a background IMAGE fill -> image fill when its
 * asset was inlined; anything dropped (image w/o asset, other fill types) is WARNED, never silent.
 */
function mapFills(node: RawNode, assetIds: Set<string>, warnings: CaptureWarning[], name: string): ContractFill[] {
  const fills: ContractFill[] = []
  for (const fill of node.fills ?? []) {
    if (fill?.type === 'SOLID') {
      const solid = fill as RawSolidFill
      fills.push({ type: 'solid', color: toColor(solid.color, solid.opacity) })
    } else if (fill?.type === 'IMAGE') {
      const url = (fill as RawImageFill).url
      if (url && assetIds.has(url)) {
        fills.push({ type: 'image', assetId: url })
      } else {
        warnings.push({
          code: 'EXTRACTOR_PARTIAL',
          severity: 'warning',
          message: `background image asset missing for ${url ?? '<unknown url>'}`,
          path: [name],
        })
      }
    } else if (fill?.type) {
      warnings.push({
        code: 'STYLE_UNSUPPORTED',
        severity: 'warning',
        message: `dropped unsupported fill type ${fill.type}`,
        path: [name],
      })
    }
  }
  return fills
}
