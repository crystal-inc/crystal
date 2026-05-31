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
 * v1 STRATEGY — FLAT-UNDER-ROOT (deliberate simplification):
 *   - root  = mapped from flatNodes[0] (the synthetic frame), rect kept as-is.
 *   - EVERY other node becomes a DIRECT child of root, coordinates made relative to root.
 *   - We do NOT infer nesting by geometry/containment — that is brittle. Containment-based
 *     hierarchy reconstruction is a future improvement; for v1 the tree is intentionally shallow.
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

// --- normalization -------------------------------------------------------------------------

export function normalizeLayerTree(flatNodes: unknown[], assets: WebImportAsset[]): NormalizeResult {
  const warnings: CaptureWarning[] = []
  const assetIds = new Set(assets.map((a) => a.id))

  const rawRoot = asRawNode(flatNodes[0])
  const rootX = num(rawRoot.x)
  const rootY = num(rawRoot.y)

  const children: WebImportLayerNode[] = []
  for (let i = 1; i < flatNodes.length; i++) {
    children.push(mapNode(asRawNode(flatNodes[i]), rootX, rootY, assetIds, warnings))
  }

  const root: WebImportLayerNode = {
    kind: 'frame',
    name: rawRoot.name ?? 'root',
    rect: { x: rootX, y: rootY, width: num(rawRoot.width), height: num(rawRoot.height) },
    opacity: clampOpacity(rawRoot.opacity),
    fills: [],
    strokes: [],
    effects: [],
    cornerRadius: 0,
    children,
  }

  return { layerTree: { root, assets }, warnings }
}

function mapNode(
  node: RawNode,
  rootX: number,
  rootY: number,
  assetIds: Set<string>,
  warnings: CaptureWarning[],
): WebImportLayerNode {
  const name = node.name ?? node.type ?? 'node'
  const rect = {
    x: num(node.x) - rootX, // coordinates made relative to root
    y: num(node.y) - rootY,
    width: num(node.width),
    height: num(node.height),
  }
  const opacity = clampOpacity(node.opacity)
  const base = {
    name,
    rect,
    opacity,
    cornerRadius: mapCornerRadius(node),
    strokes: mapStrokes(node),
    effects: mapEffects(node),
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
      },
    }
  }

  if (type === 'FRAME') {
    // Flat mode: non-root frames become leaf frames with no reconstructed children.
    return { ...base, kind: 'frame', fills: mapFills(node, assetIds, warnings, name), children: [] }
  }

  if (type === 'RECTANGLE') {
    return { ...base, kind: 'rect', fills: mapFills(node, assetIds, warnings, name) }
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
  return { ...base, kind: 'rect', fills: mapFills(node, assetIds, warnings, name) }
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
