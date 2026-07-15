import { z } from 'zod'
import { WebImportLayerTreeSchema, type WebImportLayerNode, type WebImportLayerTree } from '../web-import/layer-tree'
import { SchemaVersionSchema, Sha256HashSchema, WireIdSchema } from './evidence'
import { UsageSummarySchema } from './planning'

export const CANDIDATE_LIMITS = Object.freeze({
  maxNodes: 512,
  maxTreeDepth: 32,
  maxStringLength: 20_000,
  maxDocumentLength: 1_000_000,
  maxGeometryMagnitude: 100_000,
  maxAngleMagnitude: 360,
  minNormalizedScalar: 0,
  maxNormalizedScalar: 1,
  maxWarnings: 64,
  maxWarningMessageLength: 1_000,
  maxDecisionRefs: 64,
  maxAuthorizedRefs: 1_024,
  maxPathsPerElement: 32,
  maxPathDepth: 32,
  maxBrowserRenderBytes: 20_000_000,
  maxPaints: 8,
  maxGradientStops: 16,
  minGradientStops: 2,
  maxEffects: 8,
  maxVariableRefs: 32,
  maxVariablePropertyLength: 128,
  maxGridTracks: 64,
  maxFontFamilyLength: 256,
  minFontWeight: 1,
  maxFontWeight: 1_000,
} as const)

export const CandidateExecutorIdSchema = z.enum(['html-css-v1', 'native-dsl-v1'])
export type CandidateExecutorId = z.infer<typeof CandidateExecutorIdSchema>

const CandidateStringSchema = z.string().max(CANDIDATE_LIMITS.maxStringLength)
const GeometryCoordinateSchema = z.number().finite()
  .min(-CANDIDATE_LIMITS.maxGeometryMagnitude)
  .max(CANDIDATE_LIMITS.maxGeometryMagnitude)
const GeometryLengthSchema = z.number().finite().positive().max(CANDIDATE_LIMITS.maxGeometryMagnitude)
const GeometryNonnegativeSchema = z.number().finite().nonnegative().max(CANDIDATE_LIMITS.maxGeometryMagnitude)

const ColorSchema = z.strictObject({
  r: z.number().finite().min(CANDIDATE_LIMITS.minNormalizedScalar).max(CANDIDATE_LIMITS.maxNormalizedScalar),
  g: z.number().finite().min(CANDIDATE_LIMITS.minNormalizedScalar).max(CANDIDATE_LIMITS.maxNormalizedScalar),
  b: z.number().finite().min(CANDIDATE_LIMITS.minNormalizedScalar).max(CANDIDATE_LIMITS.maxNormalizedScalar),
  a: z.number().finite().min(CANDIDATE_LIMITS.minNormalizedScalar).max(CANDIDATE_LIMITS.maxNormalizedScalar),
})

const SolidPaintSchema = z.strictObject({ kind: z.literal('solid'), color: ColorSchema })
const GradientStopSchema = z.strictObject({
  position: z.number().finite().min(CANDIDATE_LIMITS.minNormalizedScalar).max(CANDIDATE_LIMITS.maxNormalizedScalar),
  color: ColorSchema,
})
const LinearGradientPaintSchema = z.strictObject({
  kind: z.literal('linear-gradient'),
  angle: z.number().finite().min(-CANDIDATE_LIMITS.maxAngleMagnitude).max(CANDIDATE_LIMITS.maxAngleMagnitude),
  stops: z.array(GradientStopSchema).min(CANDIDATE_LIMITS.minGradientStops).max(CANDIDATE_LIMITS.maxGradientStops),
})
const RadialGradientPaintSchema = z.strictObject({
  kind: z.literal('radial-gradient'),
  stops: z.array(GradientStopSchema).min(CANDIDATE_LIMITS.minGradientStops).max(CANDIDATE_LIMITS.maxGradientStops),
})
export const NativeCandidatePaintSchema = z.discriminatedUnion('kind', [
  SolidPaintSchema,
  LinearGradientPaintSchema,
  RadialGradientPaintSchema,
])
export type NativeCandidatePaint = z.infer<typeof NativeCandidatePaintSchema>

export const NativeCandidateStrokeSchema = z.strictObject({
  width: GeometryNonnegativeSchema,
  alignment: z.enum(['inside', 'center', 'outside']),
  paint: NativeCandidatePaintSchema,
})
export type NativeCandidateStroke = z.infer<typeof NativeCandidateStrokeSchema>

const ShadowEffectSchema = z.strictObject({
  kind: z.enum(['drop-shadow', 'inner-shadow']),
  offsetX: GeometryCoordinateSchema,
  offsetY: GeometryCoordinateSchema,
  blur: GeometryNonnegativeSchema,
  spread: GeometryCoordinateSchema,
  color: ColorSchema,
})
const BlurEffectSchema = z.strictObject({ kind: z.literal('blur'), radius: GeometryNonnegativeSchema })
export const NativeCandidateEffectSchema = z.union([ShadowEffectSchema, BlurEffectSchema])
export type NativeCandidateEffect = z.infer<typeof NativeCandidateEffectSchema>

export const NativeCandidateGeometrySchema = z.strictObject({
  x: GeometryCoordinateSchema,
  y: GeometryCoordinateSchema,
  width: GeometryLengthSchema,
  height: GeometryLengthSchema,
  rotation: z.number().finite().min(-CANDIDATE_LIMITS.maxAngleMagnitude).max(CANDIDATE_LIMITS.maxAngleMagnitude),
})
export type NativeCandidateGeometry = z.infer<typeof NativeCandidateGeometrySchema>

export const NativeCandidateLayoutSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('freeform') }),
  z.strictObject({ kind: z.literal('overlay') }),
  z.strictObject({
    kind: z.literal('flow'),
    direction: z.enum(['horizontal', 'vertical']),
    gap: GeometryNonnegativeSchema,
    align: z.enum(['start', 'center', 'end', 'stretch']),
    justify: z.enum(['start', 'center', 'end', 'space-between']),
  }),
  z.strictObject({
    kind: z.literal('grid'),
    columns: z.number().int().safe().positive().max(CANDIDATE_LIMITS.maxGridTracks),
    rows: z.number().int().safe().positive().max(CANDIDATE_LIMITS.maxGridTracks),
    columnGap: GeometryNonnegativeSchema,
    rowGap: GeometryNonnegativeSchema,
  }),
])
export type NativeCandidateLayout = z.infer<typeof NativeCandidateLayoutSchema>

const NativeCandidateVariableRefSchema = z.strictObject({
  property: z.string().min(1).max(CANDIDATE_LIMITS.maxVariablePropertyLength),
  variableRef: WireIdSchema,
})

const NativeNodeCommonFields = {
  id: WireIdSchema,
  parentId: WireIdSchema.nullable(),
  decisionId: WireIdSchema,
  name: CandidateStringSchema,
  geometry: NativeCandidateGeometrySchema,
  opacity: z.number().finite().min(CANDIDATE_LIMITS.minNormalizedScalar).max(CANDIDATE_LIMITS.maxNormalizedScalar).optional(),
  fills: z.array(NativeCandidatePaintSchema).max(CANDIDATE_LIMITS.maxPaints).optional(),
  strokes: z.array(NativeCandidateStrokeSchema).max(CANDIDATE_LIMITS.maxPaints).optional(),
  radii: z.union([
    GeometryNonnegativeSchema,
    z.tuple([GeometryNonnegativeSchema, GeometryNonnegativeSchema, GeometryNonnegativeSchema, GeometryNonnegativeSchema]),
  ]).optional(),
  effects: z.array(NativeCandidateEffectSchema).max(CANDIDATE_LIMITS.maxEffects).optional(),
  componentRef: WireIdSchema.optional(),
  materialRefs: z.array(WireIdSchema).max(CANDIDATE_LIMITS.maxDecisionRefs).optional(),
  variableRefs: z.array(NativeCandidateVariableRefSchema).max(CANDIDATE_LIMITS.maxVariableRefs).optional(),
} as const

const FrameNodeSchema = z.strictObject({
  ...NativeNodeCommonFields,
  kind: z.literal('frame'),
  fixedArtboard: z.boolean(),
  layout: NativeCandidateLayoutSchema,
})
const RectangleNodeSchema = z.strictObject({ ...NativeNodeCommonFields, kind: z.literal('rectangle') })
const EllipseNodeSchema = z.strictObject({ ...NativeNodeCommonFields, kind: z.literal('ellipse') })
const TextNodeSchema = z.strictObject({
  ...NativeNodeCommonFields,
  kind: z.literal('text'),
  characters: CandidateStringSchema,
  typography: z.strictObject({
    fontFamily: z.string().min(1).max(CANDIDATE_LIMITS.maxFontFamilyLength),
    fontSize: GeometryLengthSchema,
    fontWeight: z.number().int().safe().min(CANDIDATE_LIMITS.minFontWeight).max(CANDIDATE_LIMITS.maxFontWeight),
    fontStyle: z.enum(['normal', 'italic']),
    lineHeight: GeometryLengthSchema,
    letterSpacing: GeometryCoordinateSchema,
    textAlign: z.enum(['left', 'center', 'right', 'justify']),
  }),
})
const ImagePlaceholderNodeSchema = z.strictObject({
  ...NativeNodeCommonFields,
  kind: z.literal('image-placeholder'),
  materialRef: WireIdSchema,
  fit: z.enum(['fill', 'contain', 'cover', 'none']),
})
export const NativeCandidateNodeSchema = z.discriminatedUnion('kind', [
  FrameNodeSchema,
  RectangleNodeSchema,
  EllipseNodeSchema,
  TextNodeSchema,
  ImagePlaceholderNodeSchema,
])
export type NativeCandidateNode = z.infer<typeof NativeCandidateNodeSchema>

const NativeCandidateProgramObjectSchema = z.strictObject({
  schemaVersion: SchemaVersionSchema,
  rootId: WireIdSchema,
  nodes: z.array(NativeCandidateNodeSchema).min(1).max(CANDIDATE_LIMITS.maxNodes),
})

export const NativeCandidateProgramSchema = NativeCandidateProgramObjectSchema
  .superRefine(validateNativeCandidateProgram)
  .transform((program) => ({
    ...program,
    nodes: [...program.nodes].sort((left, right) => compareStrings(left.id, right.id)),
  }))
export type NativeCandidateProgram = z.infer<typeof NativeCandidateProgramSchema>

const CandidateIdSetSchema = z.array(WireIdSchema).min(1).max(CANDIDATE_LIMITS.maxNodes)
  .superRefine((values, context) => validateUnique(values, context, [], 'candidate element ID'))
  .transform((values) => [...values].sort(compareStrings))

const NormalizedPathSchema = z.array(z.number().int().safe().nonnegative().max(CANDIDATE_LIMITS.maxNodes - 1))
  .min(1)
  .max(CANDIDATE_LIMITS.maxPathDepth)

const HtmlCandidateSourceMapEntrySchema = z.strictObject({
  candidateElementId: WireIdSchema,
  normalizedPaths: z.array(NormalizedPathSchema).min(1).max(CANDIDATE_LIMITS.maxPathsPerElement),
})

export const HtmlCandidateSourceMapSchema = z.strictObject({
  schemaVersion: SchemaVersionSchema,
  entries: z.array(HtmlCandidateSourceMapEntrySchema).min(1).max(CANDIDATE_LIMITS.maxNodes),
})
  .superRefine(({ entries }, context) => {
    validateUnique(entries.map(({ candidateElementId }) => candidateElementId), context, ['entries'], 'source-map candidate element ID')
    for (const [entryIndex, entry] of entries.entries()) {
      validateUnique(entry.normalizedPaths.map((path) => path.join('/')), context, ['entries', entryIndex, 'normalizedPaths'], 'normalized path')
    }
  })
  .transform((sourceMap) => ({
    ...sourceMap,
    entries: [...sourceMap.entries].sort((left, right) => compareStrings(left.candidateElementId, right.candidateElementId)),
  }))
export type HtmlCandidateSourceMap = z.infer<typeof HtmlCandidateSourceMapSchema>

export const CandidateBrowserRenderSchema = z.strictObject({
  artifactId: WireIdSchema,
  artifactHash: Sha256HashSchema,
  mimeType: z.literal('image/png'),
  byteLength: z.number().int().safe().positive().max(CANDIDATE_LIMITS.maxBrowserRenderBytes),
  width: GeometryLengthSchema,
  height: GeometryLengthSchema,
})
export type CandidateBrowserRender = z.infer<typeof CandidateBrowserRenderSchema>

export const CandidateWarningCodeSchema = z.enum([
  'UNSUPPORTED_STYLE',
  'RESOURCE_BLOCKED',
  'IMPORT_PARTIAL',
  'FONT_SUBSTITUTED',
  'BROWSER_RENDER_DIFFERENCE',
])
export type CandidateWarningCode = z.infer<typeof CandidateWarningCodeSchema>

export const CandidateWarningSchema = z.strictObject({
  code: CandidateWarningCodeSchema,
  message: z.string().min(1).max(CANDIDATE_LIMITS.maxWarningMessageLength),
  candidateElementId: WireIdSchema.optional(),
})
export type CandidateWarning = z.infer<typeof CandidateWarningSchema>

const CandidateWebImportLayerTreeSchema = WebImportLayerTreeSchema.superRefine(validateCandidateLayerTree)

const HtmlCandidateSourceObjectSchema = z.strictObject({
  kind: z.literal('html-css-v1'),
  declaredCandidateElementIds: CandidateIdSetSchema,
  sanitizedDocument: z.string().min(1).max(CANDIDATE_LIMITS.maxDocumentLength),
  documentHash: Sha256HashSchema,
  layerTree: CandidateWebImportLayerTreeSchema,
  sourceMap: HtmlCandidateSourceMapSchema,
  browserRender: CandidateBrowserRenderSchema,
  hydratedRenderInputHash: Sha256HashSchema,
  warnings: z.array(CandidateWarningSchema).max(CANDIDATE_LIMITS.maxWarnings),
})
export const HtmlCandidateSourceSchema = HtmlCandidateSourceObjectSchema.superRefine((source, context) => {
  validateExactIds(
    source.declaredCandidateElementIds,
    source.sourceMap.entries.map(({ candidateElementId }) => candidateElementId),
    context,
    ['sourceMap', 'entries'],
    'HTML source map',
  )
  validateHtmlSourceMapPaths(source.layerTree, source.sourceMap, context)
  const declared = new Set(source.declaredCandidateElementIds)
  for (const [index, warning] of source.warnings.entries()) {
    if (warning.candidateElementId !== undefined && !declared.has(warning.candidateElementId)) {
      addIssue(context, ['warnings', index, 'candidateElementId'], `Unknown warning candidate element: ${warning.candidateElementId}`)
    }
  }
})
export type HtmlCandidateSource = z.infer<typeof HtmlCandidateSourceSchema>

export const NativeCandidateSourceSchema = z.strictObject({
  kind: z.literal('native-dsl-v1'),
  program: NativeCandidateProgramSchema,
  programHash: Sha256HashSchema,
})
export type NativeCandidateSource = z.infer<typeof NativeCandidateSourceSchema>

export const CandidateSourceSchema = z.union([HtmlCandidateSourceSchema, NativeCandidateSourceSchema])
export type CandidateSource = z.infer<typeof CandidateSourceSchema>

const CandidateDecisionEntrySchema = z.strictObject({
  candidateElementId: WireIdSchema,
  evidenceIds: z.array(WireIdSchema).max(CANDIDATE_LIMITS.maxDecisionRefs),
  materialRefs: z.array(WireIdSchema).max(CANDIDATE_LIMITS.maxDecisionRefs),
})
  .superRefine(({ evidenceIds, materialRefs }, context) => {
    validateUnique(evidenceIds, context, ['evidenceIds'], 'evidence reference')
    validateUnique(materialRefs, context, ['materialRefs'], 'material reference')
  })
  .transform((entry) => ({
    ...entry,
    evidenceIds: [...entry.evidenceIds].sort(compareStrings),
    materialRefs: [...entry.materialRefs].sort(compareStrings),
  }))

export const CandidateDecisionManifestSchema = z.strictObject({
  schemaVersion: SchemaVersionSchema,
  entries: z.array(CandidateDecisionEntrySchema).min(1).max(CANDIDATE_LIMITS.maxNodes),
})
  .superRefine(({ entries }, context) => {
    validateUnique(entries.map(({ candidateElementId }) => candidateElementId), context, ['entries'], 'decision candidate element ID')
  })
  .transform((manifest) => ({
    ...manifest,
    entries: [...manifest.entries].sort((left, right) => compareStrings(left.candidateElementId, right.candidateElementId)),
  }))
export type CandidateDecisionManifest = z.infer<typeof CandidateDecisionManifestSchema>

const CompleteCandidateResultSchema = z.strictObject({
  schemaVersion: SchemaVersionSchema,
  kind: z.literal('complete'),
  executorId: CandidateExecutorIdSchema,
  source: CandidateSourceSchema,
  decisionManifest: CandidateDecisionManifestSchema,
  usage: UsageSummarySchema,
  traceId: WireIdSchema,
}).superRefine((result, context) => {
  if (result.executorId !== result.source.kind) {
    addIssue(context, ['executorId'], 'Assigned executor must match the source representation')
  }
  const declaredIds = result.source.kind === 'html-css-v1'
    ? result.source.declaredCandidateElementIds
    : result.source.program.nodes.map(({ id }) => id)
  validateExactIds(
    declaredIds,
    result.decisionManifest.entries.map(({ candidateElementId }) => candidateElementId),
    context,
    ['decisionManifest', 'entries'],
    'candidate decision manifest',
  )
})
export type CompleteCandidateResult = z.infer<typeof CompleteCandidateResultSchema>

export const OutcomeUnknownCandidateResultSchema = z.strictObject({
  schemaVersion: SchemaVersionSchema,
  kind: z.literal('outcome-unknown'),
  code: z.literal('OUTCOME_UNKNOWN'),
  candidateRunId: WireIdSchema,
  traceId: WireIdSchema,
})
export type OutcomeUnknownCandidateResult = z.infer<typeof OutcomeUnknownCandidateResultSchema>

/** Structural transport validation only; authorization requires createCandidateTurnResultSchema. */
export const CandidateTurnResultSchema = z.union([
  CompleteCandidateResultSchema,
  OutcomeUnknownCandidateResultSchema,
])
export type CandidateTurnResult = z.infer<typeof CandidateTurnResultSchema>

export const CandidateAuthorizationSchema = z.strictObject({
  authorizedEvidenceIds: z.array(WireIdSchema).max(CANDIDATE_LIMITS.maxAuthorizedRefs),
  authorizedMaterialRefs: z.array(WireIdSchema).max(CANDIDATE_LIMITS.maxAuthorizedRefs),
}).superRefine(({ authorizedEvidenceIds, authorizedMaterialRefs }, context) => {
  validateUnique(authorizedEvidenceIds, context, ['authorizedEvidenceIds'], 'authorized evidence ID')
  validateUnique(authorizedMaterialRefs, context, ['authorizedMaterialRefs'], 'authorized material reference')
})
export type CandidateAuthorization = z.infer<typeof CandidateAuthorizationSchema>

/** Binds provider-authored candidate references to the stored plan artifact's authority. */
export function createCandidateTurnResultSchema(authorizationInput: unknown) {
  const authorization = CandidateAuthorizationSchema.parse(authorizationInput)
  const evidence = new Set(authorization.authorizedEvidenceIds)
  const materials = new Set(authorization.authorizedMaterialRefs)
  return CandidateTurnResultSchema.superRefine((result, context) => {
    if (result.kind !== 'complete') return
    for (const [entryIndex, entry] of result.decisionManifest.entries.entries()) {
      for (const [index, id] of entry.evidenceIds.entries()) {
        if (!evidence.has(id)) addIssue(context, ['decisionManifest', 'entries', entryIndex, 'evidenceIds', index], `Unauthorized evidence reference: ${id}`)
      }
      for (const [index, ref] of entry.materialRefs.entries()) {
        if (!materials.has(ref)) addIssue(context, ['decisionManifest', 'entries', entryIndex, 'materialRefs', index], `Unauthorized material reference: ${ref}`)
      }
    }
    if (result.source.kind === 'native-dsl-v1') validateNativeMaterialAuthority(result.source.program, materials, context)
  }).brand<'ArtifactAuthorizedCandidateTurnResult'>()
}
export type AuthorizedCandidateTurnResult = z.infer<ReturnType<typeof createCandidateTurnResultSchema>>

export const GenerateCandidateRequestSchema = z.strictObject({
  schemaVersion: SchemaVersionSchema,
  workspaceId: WireIdSchema,
  runId: WireIdSchema,
  candidateRunId: WireIdSchema,
  idempotencyKey: WireIdSchema,
  clientTraceId: WireIdSchema,
  planArtifactId: WireIdSchema,
  planArtifactHash: Sha256HashSchema,
  expectedPlanHash: Sha256HashSchema,
})
export type GenerateCandidateRequest = z.infer<typeof GenerateCandidateRequestSchema>

export const CancelCandidateRequestSchema = z.strictObject({
  schemaVersion: SchemaVersionSchema,
  workspaceId: WireIdSchema,
  runId: WireIdSchema,
  candidateRunId: WireIdSchema,
})
export type CancelCandidateRequest = z.infer<typeof CancelCandidateRequestSchema>

export const CancelCandidateResultSchema = CancelCandidateRequestSchema.extend({ kind: z.literal('cancelled') })
export type CancelCandidateResult = z.infer<typeof CancelCandidateResultSchema>

function validateNativeCandidateProgram(program: z.infer<typeof NativeCandidateProgramObjectSchema>, context: z.RefinementCtx): void {
  const byId = new Map<string, NativeCandidateNode>()
  const decisionIds: string[] = []
  for (const [index, node] of program.nodes.entries()) {
    if (byId.has(node.id)) addIssue(context, ['nodes', index, 'id'], `Duplicate native candidate element ID: ${node.id}`)
    byId.set(node.id, node)
    decisionIds.push(node.decisionId)
    if (node.materialRefs) validateUnique(node.materialRefs, context, ['nodes', index, 'materialRefs'], 'node material reference')
    if (node.variableRefs) validateUnique(node.variableRefs.map(({ property }) => property), context, ['nodes', index, 'variableRefs'], 'variable-bound property')
    validatePaintStops(node, index, context)
  }
  validateUnique(decisionIds, context, ['nodes'], 'native decision ID')

  const root = byId.get(program.rootId)
  if (!root) addIssue(context, ['rootId'], `Unknown native program root: ${program.rootId}`)
  else if (root.parentId !== null) addIssue(context, ['rootId'], 'Native program root must not have a parent')
  else if (root.kind !== 'frame' || !root.fixedArtboard) {
    addIssue(context, ['rootId'], 'Native program root must be a fixed artboard frame')
  }

  for (const [index, node] of program.nodes.entries()) {
    if (node.parentId === null) {
      if (node.id !== program.rootId) addIssue(context, ['nodes', index, 'parentId'], `Undeclared native root: ${node.id}`)
      continue
    }
    const parent = byId.get(node.parentId)
    if (!parent) {
      addIssue(context, ['nodes', index, 'parentId'], `Unknown native parent: ${node.parentId}`)
      continue
    }
    if (parent.kind !== 'frame') addIssue(context, ['nodes', index, 'parentId'], 'Only native frames may contain children')

    const ancestors = new Set([node.id])
    let cursor: NativeCandidateNode | undefined = parent
    let depth = 1
    while (cursor) {
      if (ancestors.has(cursor.id)) {
        addIssue(context, ['nodes', index, 'parentId'], 'Native candidate parents must be acyclic')
        break
      }
      ancestors.add(cursor.id)
      depth += 1
      if (depth > CANDIDATE_LIMITS.maxTreeDepth) {
        addIssue(context, ['nodes', index, 'parentId'], `Native candidate depth exceeds ${CANDIDATE_LIMITS.maxTreeDepth}`)
        break
      }
      cursor = cursor.parentId === null ? undefined : byId.get(cursor.parentId)
    }
  }
}

function validatePaintStops(node: NativeCandidateNode, nodeIndex: number, context: z.RefinementCtx): void {
  const paints: NativeCandidatePaint[] = [...(node.fills ?? []), ...(node.strokes ?? []).map(({ paint }) => paint)]
  for (const [paintIndex, paint] of paints.entries()) {
    if (paint.kind === 'solid') continue
    for (let index = 1; index < paint.stops.length; index += 1) {
      if (paint.stops[index - 1]!.position > paint.stops[index]!.position) {
        addIssue(context, ['nodes', nodeIndex, 'paints', paintIndex, 'stops', index], 'Gradient stops must be ordered by position')
      }
    }
  }
}

function validateNativeMaterialAuthority(program: NativeCandidateProgram, materials: ReadonlySet<string>, context: z.RefinementCtx): void {
  for (const [nodeIndex, node] of program.nodes.entries()) {
    const refs = [
      ...(node.componentRef === undefined ? [] : [node.componentRef]),
      ...(node.materialRefs ?? []),
      ...(node.variableRefs ?? []).map(({ variableRef }) => variableRef),
      ...(node.kind === 'image-placeholder' ? [node.materialRef] : []),
    ]
    for (const [index, ref] of refs.entries()) {
      if (!materials.has(ref)) addIssue(context, ['source', 'program', 'nodes', nodeIndex, 'refs', index], `Unauthorized native material reference: ${ref}`)
    }
  }
}

function validateCandidateLayerTree(tree: WebImportLayerTree, context: z.RefinementCtx): void {
  let count = 0
  const visit = (node: WebImportLayerNode, depth: number, path: (string | number)[]): void => {
    count += 1
    if (count > CANDIDATE_LIMITS.maxNodes) addIssue(context, path, `Candidate layer tree exceeds ${CANDIDATE_LIMITS.maxNodes} nodes`)
    if (depth > CANDIDATE_LIMITS.maxTreeDepth) addIssue(context, path, `Candidate layer tree exceeds depth ${CANDIDATE_LIMITS.maxTreeDepth}`)
    if (node.fills.length > CANDIDATE_LIMITS.maxPaints) addIssue(context, [...path, 'fills'], 'Candidate layer has too many fills')
    if ((node.strokes?.length ?? 0) > CANDIDATE_LIMITS.maxPaints) addIssue(context, [...path, 'strokes'], 'Candidate layer has too many strokes')
    if ((node.effects?.length ?? 0) > CANDIDATE_LIMITS.maxEffects) addIssue(context, [...path, 'effects'], 'Candidate layer has too many effects')
    for (const [key, value] of Object.entries(node)) {
      if (key !== 'children') validateLayerScalars(value, context, [...path, key])
    }
    validateRect(node.rect, context, [...path, 'rect'])
    if (node.kind === 'frame') node.children.forEach((child, index) => visit(child, depth + 1, [...path, 'children', index]))
  }
  visit(tree.root, 1, ['root'])
  if (tree.assets.length > CANDIDATE_LIMITS.maxNodes) addIssue(context, ['assets'], 'Candidate layer tree has too many assets')
  let totalAssetLength = 0
  for (const [index, asset] of tree.assets.entries()) {
    validateLayerString(asset.id, context, ['assets', index, 'id'])
    if (asset.dataUrl.length > CANDIDATE_LIMITS.maxDocumentLength) addIssue(context, ['assets', index, 'dataUrl'], 'Candidate asset data URL is too long')
    totalAssetLength += asset.dataUrl.length
  }
  if (totalAssetLength > CANDIDATE_LIMITS.maxDocumentLength) addIssue(context, ['assets'], 'Candidate asset data exceeds protocol bounds')
}

function validateHtmlSourceMapPaths(
  tree: WebImportLayerTree,
  sourceMap: HtmlCandidateSourceMap,
  context: z.RefinementCtx,
): void {
  for (const [entryIndex, entry] of sourceMap.entries.entries()) {
    for (const [pathIndex, path] of entry.normalizedPaths.entries()) {
      const issuePath = ['sourceMap', 'entries', entryIndex, 'normalizedPaths', pathIndex] as (string | number)[]
      if (path[0] !== 0) {
        addIssue(context, [...issuePath, 0], 'Normalized layer paths must begin at root sentinel 0')
        continue
      }
      let node: WebImportLayerNode = tree.root
      for (let segmentIndex = 1; segmentIndex < path.length; segmentIndex += 1) {
        if (node.kind !== 'frame') {
          addIssue(context, [...issuePath, segmentIndex], 'Normalized layer path cannot descend through a non-frame node')
          break
        }
        const childIndex = path[segmentIndex]!
        const child = node.children[childIndex]
        if (child === undefined) {
          addIssue(context, [...issuePath, segmentIndex], `Normalized layer child index is out of range: ${childIndex}`)
          break
        }
        node = child
      }
    }
  }
}

function validateRect(rect: { x: number; y: number; width: number; height: number }, context: z.RefinementCtx, path: (string | number)[]): void {
  for (const [key, value] of Object.entries(rect)) {
    validateFiniteNumber(value, context, [...path, key])
    if (Math.abs(value) > CANDIDATE_LIMITS.maxGeometryMagnitude) addIssue(context, [...path, key], 'Candidate layer geometry exceeds protocol bounds')
  }
  if (rect.width < 0) addIssue(context, [...path, 'width'], 'Candidate layer width must be nonnegative')
  if (rect.height < 0) addIssue(context, [...path, 'height'], 'Candidate layer height must be nonnegative')
}

function validateFiniteNumber(value: number, context: z.RefinementCtx, path: (string | number)[]): void {
  if (!Number.isFinite(value)) addIssue(context, path, 'Candidate numeric values must be finite')
}

function validateLayerString(value: string, context: z.RefinementCtx, path: (string | number)[]): void {
  if (value.length > CANDIDATE_LIMITS.maxStringLength) addIssue(context, path, `Candidate string exceeds ${CANDIDATE_LIMITS.maxStringLength} characters`)
}

function validateLayerScalars(value: unknown, context: z.RefinementCtx, path: (string | number)[]): void {
  if (typeof value === 'number') {
    validateFiniteNumber(value, context, path)
    if (Math.abs(value) > CANDIDATE_LIMITS.maxGeometryMagnitude) {
      addIssue(context, path, 'Candidate numeric value exceeds protocol bounds')
    }
    return
  }
  if (typeof value === 'string') {
    validateLayerString(value, context, path)
    return
  }
  if (Array.isArray(value)) {
    value.forEach((item, index) => validateLayerScalars(item, context, [...path, index]))
    return
  }
  if (value !== null && typeof value === 'object') {
    for (const [key, child] of Object.entries(value)) validateLayerScalars(child, context, [...path, key])
  }
}

function validateExactIds(
  expected: readonly string[],
  actual: readonly string[],
  context: z.RefinementCtx,
  path: (string | number)[],
  label: string,
): void {
  const expectedSet = new Set(expected)
  const actualSet = new Set(actual)
  for (const id of expectedSet) if (!actualSet.has(id)) addIssue(context, path, `${label} is missing candidate element: ${id}`)
  for (const id of actualSet) if (!expectedSet.has(id)) addIssue(context, path, `${label} has undeclared candidate element: ${id}`)
}

function validateUnique(values: readonly string[], context: z.RefinementCtx, path: (string | number)[], label: string): void {
  const seen = new Set<string>()
  for (const [index, value] of values.entries()) {
    if (seen.has(value)) addIssue(context, [...path, index], `Duplicate ${label}: ${value}`)
    seen.add(value)
  }
}

function addIssue(context: z.RefinementCtx, path: (string | number)[], message: string): void {
  context.addIssue({ code: z.ZodIssueCode.custom, path, message })
}

function compareStrings(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0
}
