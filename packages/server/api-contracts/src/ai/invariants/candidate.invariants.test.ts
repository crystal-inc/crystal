import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import {
  CANDIDATE_LIMITS,
  CandidateAuthorizationSchema,
  CandidateBrowserRenderSchema,
  CandidateDecisionManifestSchema,
  CandidateTurnResultSchema,
  CandidateWarningSchema,
  GenerateCandidateRequestSchema,
  HtmlCandidateSourceMapSchema,
  NativeCandidateEffectSchema,
  NativeCandidateGeometrySchema,
  NativeCandidateLayoutSchema,
  NativeCandidateNodeSchema,
  NativeCandidatePaintSchema,
  NativeCandidateProgramSchema,
  createCandidateTurnResultSchema,
} from '../candidate'

const HASH = 'a'.repeat(64)

describe('candidate wire invariants', () => {
  it('canonically roundtrips every valid executor result', () => {
    fc.assert(fc.property(fc.constantFrom(htmlCompleteResult(), nativeCompleteResult()), (input) => {
      const parsed = CandidateTurnResultSchema.parse(input)
      expect(CandidateTurnResultSchema.parse(JSON.parse(JSON.stringify(parsed)))).toEqual(parsed)
    }))
  })

  it('roundtrips valid artifact-bound generation requests', () => {
    fc.assert(fc.property(wireToken(), hash(), hash(), (suffix, artifactHash, planHash) => {
      const input = {
        ...generateRequest(),
        candidateRunId: `candidate-${suffix}`,
        idempotencyKey: `idem-${suffix}`,
        planArtifactHash: artifactHash,
        expectedPlanHash: planHash,
      }
      const parsed = GenerateCandidateRequestSchema.parse(input)
      expect(GenerateCandidateRequestSchema.parse(JSON.parse(JSON.stringify(parsed)))).toEqual(parsed)
    }))
  })

  it('rejects every string and collection immediately past its public bound', () => {
    fc.assert(fc.property(fc.constantFrom('x', 'é'), (character) => {
      const native = nativeCompleteResult()
      const html = htmlCompleteResult()
      const root = html.source.layerTree.root
      expect(NativeCandidateProgramSchema.safeParse({
        ...native.source.program,
        nodes: [{ ...native.source.program.nodes[0], name: character.repeat(CANDIDATE_LIMITS.maxStringLength + 1) }],
      }).success).toBe(false)
      expect(CandidateAuthorizationSchema.safeParse({
        authorizedEvidenceIds: [],
        authorizedMaterialRefs: Array.from({ length: CANDIDATE_LIMITS.maxAuthorizedRefs + 1 }, (_, index) => `material-${index}`),
      }).success).toBe(false)
      expect(CandidateTurnResultSchema.safeParse({
        ...html,
        source: { ...html.source, sanitizedDocument: character.repeat(CANDIDATE_LIMITS.maxDocumentLength + 1) },
      }).success).toBe(false)
      expect(CandidateTurnResultSchema.safeParse({
        ...html,
        source: {
          ...html.source,
          layerTree: {
            ...html.source.layerTree,
            assets: Array.from({ length: CANDIDATE_LIMITS.maxNodes + 1 }, (_, index) => ({ id: `asset-${index}`, dataUrl: 'data:,' })),
          },
        },
      }).success).toBe(false)
      expect(CandidateTurnResultSchema.safeParse({
        ...html,
        source: {
          ...html.source,
          layerTree: {
            ...html.source.layerTree,
            root: {
              ...root,
              fills: Array.from({ length: CANDIDATE_LIMITS.maxPaints + 1 }, () => ({
                type: 'solid', color: { r: 0, g: 0, b: 0, a: 1 },
              })),
              effects: Array.from({ length: CANDIDATE_LIMITS.maxEffects + 1 }, () => ({
                type: 'drop-shadow', color: { r: 0, g: 0, b: 0, a: 1 }, offset: { x: 0, y: 0 }, blur: 1, spread: 0,
              })),
            },
          },
        },
      }).success).toBe(false)
      expect(NativeCandidateProgramSchema.safeParse({
        ...native.source.program,
        nodes: Array.from({ length: CANDIDATE_LIMITS.maxNodes + 1 }, (_, index) => ({
          ...native.source.program.nodes[0], id: `node-${index}`,
        })),
      }).success).toBe(false)
      expect(CandidateTurnResultSchema.safeParse({
        ...html,
        source: {
          ...html.source,
          warnings: Array.from({ length: CANDIDATE_LIMITS.maxWarnings + 1 }, () => ({ code: 'IMPORT_PARTIAL', message: 'warning' })),
        },
      }).success).toBe(false)

      expect(CandidateTurnResultSchema.safeParse({
        ...html,
        decisionManifest: {
          schemaVersion: 1,
          entries: [{
            candidateElementId: 'root',
            evidenceIds: Array.from({ length: CANDIDATE_LIMITS.maxDecisionRefs + 1 }, (_, index) => `evidence-${index}`),
            materialRefs: [],
          }],
        },
      }).success).toBe(false)
      expect(CandidateTurnResultSchema.safeParse({
        ...html,
        source: {
          ...html.source,
          sourceMap: {
            schemaVersion: 1,
            entries: [{
              candidateElementId: 'root',
              normalizedPaths: Array.from({ length: CANDIDATE_LIMITS.maxPathsPerElement + 1 }, (_, index) => [index]),
            }],
          },
        },
      }).success).toBe(false)
      expect(CandidateTurnResultSchema.safeParse({
        ...html,
        source: {
          ...html.source,
          browserRender: { ...html.source.browserRender, byteLength: CANDIDATE_LIMITS.maxBrowserRenderBytes + 1 },
        },
      }).success).toBe(false)

      const nativeRoot = native.source.program.nodes[0]!
      expect(NativeCandidateProgramSchema.safeParse({
        ...native.source.program,
        nodes: [{
          ...nativeRoot,
          fills: Array.from({ length: CANDIDATE_LIMITS.maxPaints + 1 }, () => ({
            kind: 'solid', color: { r: 0, g: 0, b: 0, a: 1 },
          })),
        }],
      }).success).toBe(false)
      expect(NativeCandidateProgramSchema.safeParse({
        ...native.source.program,
        nodes: [{
          ...nativeRoot,
          fills: [{
            kind: 'linear-gradient', angle: 0,
            stops: Array.from({ length: CANDIDATE_LIMITS.maxGradientStops + 1 }, (_, index) => ({
              position: index / CANDIDATE_LIMITS.maxGradientStops,
              color: { r: 0, g: 0, b: 0, a: 1 },
            })),
          }],
        }],
      }).success).toBe(false)
      expect(NativeCandidateProgramSchema.safeParse({
        ...native.source.program,
        nodes: [{
          ...nativeRoot,
          effects: Array.from({ length: CANDIDATE_LIMITS.maxEffects + 1 }, () => ({ kind: 'blur', radius: 1 })),
        }],
      }).success).toBe(false)
      expect(NativeCandidateProgramSchema.safeParse({
        ...native.source.program,
        nodes: [{
          ...nativeRoot,
          variableRefs: Array.from({ length: CANDIDATE_LIMITS.maxVariableRefs + 1 }, (_, index) => ({
            property: `property-${index}`, variableRef: `variable-${index}`,
          })),
        }],
      }).success).toBe(false)
    }), { numRuns: 2 })
  })

  it('accepts each inclusive numeric boundary and rejects its immediate successor', () => {
    fc.assert(fc.property(fc.constantFrom(
      'geometry-coordinate',
      'geometry-length',
      'rotation',
      'unit-scalar',
      'opacity',
      'gradient-angle',
      'gradient-stop',
      'stroke-width',
      'radii',
      'effect-coordinate',
      'effect-radius',
      'grid-columns',
      'grid-rows',
      'layout-gap',
      'font-weight',
      'typography-length',
      'typography-spacing',
      'browser-bytes',
      'browser-width',
      'path-index',
    ), (boundary) => {
      switch (boundary) {
        case 'geometry-coordinate': {
          expect(NativeCandidateGeometrySchema.safeParse({ ...geometry(), x: CANDIDATE_LIMITS.maxGeometryMagnitude }).success).toBe(true)
          expect(NativeCandidateGeometrySchema.safeParse({ ...geometry(), x: CANDIDATE_LIMITS.maxGeometryMagnitude + 1 }).success).toBe(false)
          expect(NativeCandidateGeometrySchema.safeParse({ ...geometry(), x: -CANDIDATE_LIMITS.maxGeometryMagnitude }).success).toBe(true)
          expect(NativeCandidateGeometrySchema.safeParse({ ...geometry(), x: -CANDIDATE_LIMITS.maxGeometryMagnitude - 1 }).success).toBe(false)
          break
        }
        case 'geometry-length':
          expect(NativeCandidateGeometrySchema.safeParse({ ...geometry(), width: CANDIDATE_LIMITS.maxGeometryMagnitude }).success).toBe(true)
          expect(NativeCandidateGeometrySchema.safeParse({ ...geometry(), width: CANDIDATE_LIMITS.maxGeometryMagnitude + 1 }).success).toBe(false)
          expect(NativeCandidateGeometrySchema.safeParse({ ...geometry(), width: 0 }).success).toBe(false)
          break
        case 'rotation':
          expect(NativeCandidateGeometrySchema.safeParse({ ...geometry(), rotation: CANDIDATE_LIMITS.maxAngleMagnitude }).success).toBe(true)
          expect(NativeCandidateGeometrySchema.safeParse({ ...geometry(), rotation: CANDIDATE_LIMITS.maxAngleMagnitude + 1 }).success).toBe(false)
          expect(NativeCandidateGeometrySchema.safeParse({ ...geometry(), rotation: -CANDIDATE_LIMITS.maxAngleMagnitude - 1 }).success).toBe(false)
          break
        case 'unit-scalar':
          expect(NativeCandidatePaintSchema.safeParse(solidPaint(CANDIDATE_LIMITS.maxNormalizedScalar)).success).toBe(true)
          expect(NativeCandidatePaintSchema.safeParse(solidPaint(CANDIDATE_LIMITS.maxNormalizedScalar + Number.EPSILON)).success).toBe(false)
          expect(NativeCandidatePaintSchema.safeParse(solidPaint(-Number.EPSILON)).success).toBe(false)
          break
        case 'opacity':
          expect(NativeCandidateNodeSchema.safeParse(frameNode({ opacity: CANDIDATE_LIMITS.maxNormalizedScalar })).success).toBe(true)
          expect(NativeCandidateNodeSchema.safeParse(frameNode({ opacity: CANDIDATE_LIMITS.maxNormalizedScalar + Number.EPSILON })).success).toBe(false)
          expect(NativeCandidateNodeSchema.safeParse(frameNode({ opacity: -Number.EPSILON })).success).toBe(false)
          break
        case 'gradient-angle':
          expect(NativeCandidatePaintSchema.safeParse(linearGradient({ angle: CANDIDATE_LIMITS.maxAngleMagnitude })).success).toBe(true)
          expect(NativeCandidatePaintSchema.safeParse(linearGradient({ angle: CANDIDATE_LIMITS.maxAngleMagnitude + 1 })).success).toBe(false)
          break
        case 'gradient-stop':
          expect(NativeCandidatePaintSchema.safeParse(linearGradient({ lastPosition: CANDIDATE_LIMITS.maxNormalizedScalar })).success).toBe(true)
          expect(NativeCandidatePaintSchema.safeParse(linearGradient({ lastPosition: CANDIDATE_LIMITS.maxNormalizedScalar + Number.EPSILON })).success).toBe(false)
          break
        case 'stroke-width':
          expect(NativeCandidateNodeSchema.safeParse(frameNode({ strokes: [{ width: CANDIDATE_LIMITS.maxGeometryMagnitude, alignment: 'inside', paint: solidPaint(1) }] })).success).toBe(true)
          expect(NativeCandidateNodeSchema.safeParse(frameNode({ strokes: [{ width: CANDIDATE_LIMITS.maxGeometryMagnitude + 1, alignment: 'inside', paint: solidPaint(1) }] })).success).toBe(false)
          expect(NativeCandidateNodeSchema.safeParse(frameNode({ strokes: [{ width: -Number.EPSILON, alignment: 'inside', paint: solidPaint(1) }] })).success).toBe(false)
          break
        case 'radii':
          expect(NativeCandidateNodeSchema.safeParse(frameNode({ radii: CANDIDATE_LIMITS.maxGeometryMagnitude })).success).toBe(true)
          expect(NativeCandidateNodeSchema.safeParse(frameNode({ radii: CANDIDATE_LIMITS.maxGeometryMagnitude + 1 })).success).toBe(false)
          expect(NativeCandidateNodeSchema.safeParse(frameNode({ radii: -Number.EPSILON })).success).toBe(false)
          break
        case 'effect-coordinate':
          expect(NativeCandidateEffectSchema.safeParse(shadowEffect({ offsetX: CANDIDATE_LIMITS.maxGeometryMagnitude })).success).toBe(true)
          expect(NativeCandidateEffectSchema.safeParse(shadowEffect({ offsetX: CANDIDATE_LIMITS.maxGeometryMagnitude + 1 })).success).toBe(false)
          break
        case 'effect-radius':
          expect(NativeCandidateEffectSchema.safeParse({ kind: 'blur', radius: CANDIDATE_LIMITS.maxGeometryMagnitude }).success).toBe(true)
          expect(NativeCandidateEffectSchema.safeParse({ kind: 'blur', radius: CANDIDATE_LIMITS.maxGeometryMagnitude + 1 }).success).toBe(false)
          expect(NativeCandidateEffectSchema.safeParse({ kind: 'blur', radius: -Number.EPSILON }).success).toBe(false)
          break
        case 'grid-columns':
          expect(NativeCandidateLayoutSchema.safeParse(gridLayout({ columns: CANDIDATE_LIMITS.maxGridTracks })).success).toBe(true)
          expect(NativeCandidateLayoutSchema.safeParse(gridLayout({ columns: CANDIDATE_LIMITS.maxGridTracks + 1 })).success).toBe(false)
          expect(NativeCandidateLayoutSchema.safeParse(gridLayout({ columns: 0 })).success).toBe(false)
          break
        case 'grid-rows':
          expect(NativeCandidateLayoutSchema.safeParse(gridLayout({ rows: CANDIDATE_LIMITS.maxGridTracks })).success).toBe(true)
          expect(NativeCandidateLayoutSchema.safeParse(gridLayout({ rows: CANDIDATE_LIMITS.maxGridTracks + 1 })).success).toBe(false)
          expect(NativeCandidateLayoutSchema.safeParse(gridLayout({ rows: 0 })).success).toBe(false)
          break
        case 'layout-gap':
          expect(NativeCandidateLayoutSchema.safeParse(gridLayout({ columnGap: CANDIDATE_LIMITS.maxGeometryMagnitude, rowGap: CANDIDATE_LIMITS.maxGeometryMagnitude })).success).toBe(true)
          expect(NativeCandidateLayoutSchema.safeParse(gridLayout({ columnGap: CANDIDATE_LIMITS.maxGeometryMagnitude + 1 })).success).toBe(false)
          expect(NativeCandidateLayoutSchema.safeParse(gridLayout({ rowGap: -Number.EPSILON })).success).toBe(false)
          break
        case 'font-weight':
          expect(NativeCandidateNodeSchema.safeParse(textNode({ fontWeight: CANDIDATE_LIMITS.maxFontWeight })).success).toBe(true)
          expect(NativeCandidateNodeSchema.safeParse(textNode({ fontWeight: CANDIDATE_LIMITS.maxFontWeight + 1 })).success).toBe(false)
          expect(NativeCandidateNodeSchema.safeParse(textNode({ fontWeight: CANDIDATE_LIMITS.minFontWeight - 1 })).success).toBe(false)
          break
        case 'typography-length':
          expect(NativeCandidateNodeSchema.safeParse(textNode({ fontSize: CANDIDATE_LIMITS.maxGeometryMagnitude, lineHeight: CANDIDATE_LIMITS.maxGeometryMagnitude })).success).toBe(true)
          expect(NativeCandidateNodeSchema.safeParse(textNode({ fontSize: CANDIDATE_LIMITS.maxGeometryMagnitude + 1 })).success).toBe(false)
          expect(NativeCandidateNodeSchema.safeParse(textNode({ lineHeight: 0 })).success).toBe(false)
          break
        case 'typography-spacing':
          expect(NativeCandidateNodeSchema.safeParse(textNode({ letterSpacing: CANDIDATE_LIMITS.maxGeometryMagnitude })).success).toBe(true)
          expect(NativeCandidateNodeSchema.safeParse(textNode({ letterSpacing: CANDIDATE_LIMITS.maxGeometryMagnitude + 1 })).success).toBe(false)
          expect(NativeCandidateNodeSchema.safeParse(textNode({ letterSpacing: -CANDIDATE_LIMITS.maxGeometryMagnitude - 1 })).success).toBe(false)
          break
        case 'browser-bytes':
          expect(CandidateBrowserRenderSchema.safeParse(browserRender({ byteLength: CANDIDATE_LIMITS.maxBrowserRenderBytes })).success).toBe(true)
          expect(CandidateBrowserRenderSchema.safeParse(browserRender({ byteLength: CANDIDATE_LIMITS.maxBrowserRenderBytes + 1 })).success).toBe(false)
          expect(CandidateBrowserRenderSchema.safeParse(browserRender({ byteLength: 0 })).success).toBe(false)
          break
        case 'browser-width':
          expect(CandidateBrowserRenderSchema.safeParse(browserRender({ width: CANDIDATE_LIMITS.maxGeometryMagnitude, height: CANDIDATE_LIMITS.maxGeometryMagnitude })).success).toBe(true)
          expect(CandidateBrowserRenderSchema.safeParse(browserRender({ width: CANDIDATE_LIMITS.maxGeometryMagnitude + 1 })).success).toBe(false)
          expect(CandidateBrowserRenderSchema.safeParse(browserRender({ height: CANDIDATE_LIMITS.maxGeometryMagnitude + 1 })).success).toBe(false)
          expect(CandidateBrowserRenderSchema.safeParse(browserRender({ width: 0, height: 0 })).success).toBe(false)
          break
        case 'path-index':
          expect(HtmlCandidateSourceMapSchema.safeParse({ schemaVersion: 1, entries: [{ candidateElementId: 'root', normalizedPaths: [[0, CANDIDATE_LIMITS.maxNodes - 1]] }] }).success).toBe(true)
          expect(HtmlCandidateSourceMapSchema.safeParse({ schemaVersion: 1, entries: [{ candidateElementId: 'root', normalizedPaths: [[0, CANDIDATE_LIMITS.maxNodes]] }] }).success).toBe(false)
          expect(HtmlCandidateSourceMapSchema.safeParse({ schemaVersion: 1, entries: [{ candidateElementId: 'root', normalizedPaths: [[0, -1]] }] }).success).toBe(false)
          break
      }
    }))
  })

  it('accepts each inline string boundary and rejects empty or oversized values', () => {
    fc.assert(fc.property(fc.constantFrom('candidate-name', 'document', 'variable-property', 'font-family', 'warning-message'), (boundary) => {
      switch (boundary) {
        case 'candidate-name':
          expect(NativeCandidateNodeSchema.safeParse(frameNode({ name: 'x'.repeat(CANDIDATE_LIMITS.maxStringLength) })).success).toBe(true)
          expect(NativeCandidateNodeSchema.safeParse(frameNode({ name: 'x'.repeat(CANDIDATE_LIMITS.maxStringLength + 1) })).success).toBe(false)
          break
        case 'document': {
          const html = htmlCompleteResult()
          expect(CandidateTurnResultSchema.safeParse({ ...html, source: { ...html.source, sanitizedDocument: 'x'.repeat(CANDIDATE_LIMITS.maxDocumentLength) } }).success).toBe(true)
          expect(CandidateTurnResultSchema.safeParse({ ...html, source: { ...html.source, sanitizedDocument: 'x'.repeat(CANDIDATE_LIMITS.maxDocumentLength + 1) } }).success).toBe(false)
          expect(CandidateTurnResultSchema.safeParse({ ...html, source: { ...html.source, sanitizedDocument: '' } }).success).toBe(false)
          break
        }
        case 'variable-property':
          expect(NativeCandidateNodeSchema.safeParse(frameNode({
            variableRefs: [{ property: 'x'.repeat(CANDIDATE_LIMITS.maxVariablePropertyLength), variableRef: 'variable-1' }],
          })).success).toBe(true)
          expect(NativeCandidateNodeSchema.safeParse(frameNode({
            variableRefs: [{ property: 'x'.repeat(CANDIDATE_LIMITS.maxVariablePropertyLength + 1), variableRef: 'variable-1' }],
          })).success).toBe(false)
          expect(NativeCandidateNodeSchema.safeParse(frameNode({ variableRefs: [{ property: '', variableRef: 'variable-1' }] })).success).toBe(false)
          break
        case 'font-family':
          expect(NativeCandidateNodeSchema.safeParse(textNode({ fontFamily: 'x'.repeat(CANDIDATE_LIMITS.maxFontFamilyLength) })).success).toBe(true)
          expect(NativeCandidateNodeSchema.safeParse(textNode({ fontFamily: 'x'.repeat(CANDIDATE_LIMITS.maxFontFamilyLength + 1) })).success).toBe(false)
          expect(NativeCandidateNodeSchema.safeParse(textNode({ fontFamily: '' })).success).toBe(false)
          break
        case 'warning-message':
          expect(CandidateWarningSchema.safeParse({ code: 'IMPORT_PARTIAL', message: 'x'.repeat(CANDIDATE_LIMITS.maxWarningMessageLength) }).success).toBe(true)
          expect(CandidateWarningSchema.safeParse({ code: 'IMPORT_PARTIAL', message: 'x'.repeat(CANDIDATE_LIMITS.maxWarningMessageLength + 1) }).success).toBe(false)
          expect(CandidateWarningSchema.safeParse({ code: 'IMPORT_PARTIAL', message: '' }).success).toBe(false)
          expect(CandidateWarningSchema.safeParse({ code: 'FUTURE_WARNING', message: 'warning' }).success).toBe(false)
          break
      }
    }))
  })

  it('accepts aggregate values at every public maximum and rejects the next value', () => {
    fc.assert(fc.property(fc.constant(undefined), () => {
      const maxPaths = Array.from({ length: CANDIDATE_LIMITS.maxPathsPerElement }, (_, index) => [0, ...Array(index).fill(0)])
      expect(HtmlCandidateSourceMapSchema.safeParse({
        schemaVersion: 1,
        entries: [{ candidateElementId: 'root', normalizedPaths: maxPaths }],
      }).success).toBe(true)
      expect(HtmlCandidateSourceMapSchema.safeParse({
        schemaVersion: 1,
        entries: [{ candidateElementId: 'root', normalizedPaths: [...maxPaths, [0, 1]] }],
      }).success).toBe(false)
      expect(HtmlCandidateSourceMapSchema.safeParse({
        schemaVersion: 1,
        entries: [{ candidateElementId: 'root', normalizedPaths: [[0, ...Array(CANDIDATE_LIMITS.maxPathDepth - 1).fill(0)]] }],
      }).success).toBe(true)
      expect(HtmlCandidateSourceMapSchema.safeParse({
        schemaVersion: 1,
        entries: [{ candidateElementId: 'root', normalizedPaths: [[0, ...Array(CANDIDATE_LIMITS.maxPathDepth).fill(0)]] }],
      }).success).toBe(false)

      const refs = Array.from({ length: CANDIDATE_LIMITS.maxDecisionRefs }, (_, index) => `ref-${index}`)
      expect(CandidateDecisionManifestSchema.safeParse({
        schemaVersion: 1, entries: [{ candidateElementId: 'root', evidenceIds: refs, materialRefs: refs }],
      }).success).toBe(true)
      expect(CandidateDecisionManifestSchema.safeParse({
        schemaVersion: 1, entries: [{ candidateElementId: 'root', evidenceIds: [...refs, 'ref-over'], materialRefs: [] }],
      }).success).toBe(false)

      const authorized = Array.from({ length: CANDIDATE_LIMITS.maxAuthorizedRefs }, (_, index) => `authorized-${index}`)
      expect(CandidateAuthorizationSchema.safeParse({ authorizedEvidenceIds: authorized, authorizedMaterialRefs: authorized }).success).toBe(true)
      expect(CandidateAuthorizationSchema.safeParse({ authorizedEvidenceIds: [...authorized, 'authorized-over'], authorizedMaterialRefs: [] }).success).toBe(false)

      const root = frameNode({
        fills: Array.from({ length: CANDIDATE_LIMITS.maxPaints }, () => solidPaint(1)),
        strokes: Array.from({ length: CANDIDATE_LIMITS.maxPaints }, () => ({ width: 1, alignment: 'inside', paint: solidPaint(1) })),
        effects: Array.from({ length: CANDIDATE_LIMITS.maxEffects }, () => ({ kind: 'blur', radius: 1 })),
        variableRefs: Array.from({ length: CANDIDATE_LIMITS.maxVariableRefs }, (_, index) => ({ property: `property-${index}`, variableRef: `variable-${index}` })),
      })
      expect(NativeCandidateNodeSchema.safeParse(root).success).toBe(true)
      expect(NativeCandidateNodeSchema.safeParse(frameNode({
        strokes: Array.from({ length: CANDIDATE_LIMITS.maxPaints + 1 }, () => ({ width: 1, alignment: 'inside', paint: solidPaint(1) })),
      })).success).toBe(false)
      const nodeMaterialRefs = Array.from({ length: CANDIDATE_LIMITS.maxDecisionRefs }, (_, index) => `material-${index}`)
      expect(NativeCandidateNodeSchema.safeParse(frameNode({ materialRefs: nodeMaterialRefs })).success).toBe(true)
      expect(NativeCandidateNodeSchema.safeParse(frameNode({ materialRefs: [...nodeMaterialRefs, 'material-over'] })).success).toBe(false)

      expect(NativeCandidatePaintSchema.safeParse(linearGradient({ stopCount: CANDIDATE_LIMITS.minGradientStops })).success).toBe(true)
      expect(NativeCandidatePaintSchema.safeParse(linearGradient({ stopCount: CANDIDATE_LIMITS.minGradientStops - 1 })).success).toBe(false)
      expect(NativeCandidatePaintSchema.safeParse(linearGradient({ stopCount: CANDIDATE_LIMITS.maxGradientStops })).success).toBe(true)
      expect(NativeCandidatePaintSchema.safeParse(linearGradient({ stopCount: CANDIDATE_LIMITS.maxGradientStops + 1 })).success).toBe(false)

      const html = htmlCompleteResult()
      const assets = Array.from({ length: CANDIDATE_LIMITS.maxNodes }, (_, index) => ({ id: `asset-${index}`, dataUrl: 'data:,' }))
      expect(CandidateTurnResultSchema.safeParse({ ...html, source: { ...html.source, layerTree: { ...html.source.layerTree, assets } } }).success).toBe(true)
      const exactAssetDataUrl = `data:${'x'.repeat(CANDIDATE_LIMITS.maxDocumentLength - 5)}`
      expect(CandidateTurnResultSchema.safeParse({
        ...html,
        source: { ...html.source, layerTree: { ...html.source.layerTree, assets: [{ id: 'asset-1', dataUrl: exactAssetDataUrl }] } },
      }).success).toBe(true)
      expect(CandidateTurnResultSchema.safeParse({
        ...html,
        source: { ...html.source, layerTree: { ...html.source.layerTree, assets: [{ id: 'asset-1', dataUrl: `${exactAssetDataUrl}x` }] } },
      }).success).toBe(false)
      const warnings = Array.from({ length: CANDIDATE_LIMITS.maxWarnings }, () => ({ code: 'IMPORT_PARTIAL', message: 'warning' }))
      expect(CandidateTurnResultSchema.safeParse({ ...html, source: { ...html.source, warnings } }).success).toBe(true)

      const webRoot = html.source.layerTree.root
      const webPaint = { type: 'solid', color: { r: 0, g: 0, b: 0, a: 1 } }
      const webStroke = { color: { r: 0, g: 0, b: 0, a: 1 }, weight: 1 }
      const webEffect = { type: 'drop-shadow', color: { r: 0, g: 0, b: 0, a: 1 }, offset: { x: 0, y: 0 }, blur: 1, spread: 0 }
      expect(CandidateTurnResultSchema.safeParse({
        ...html,
        source: { ...html.source, layerTree: { ...html.source.layerTree, root: { ...webRoot, fills: Array(CANDIDATE_LIMITS.maxPaints).fill(webPaint), strokes: Array(CANDIDATE_LIMITS.maxPaints).fill(webStroke), effects: Array(CANDIDATE_LIMITS.maxEffects).fill(webEffect) } } },
      }).success).toBe(true)
      expect(CandidateTurnResultSchema.safeParse({
        ...html,
        source: { ...html.source, layerTree: { ...html.source.layerTree, root: { ...webRoot, fills: Array(CANDIDATE_LIMITS.maxPaints + 1).fill(webPaint) } } },
      }).success).toBe(false)
      expect(CandidateTurnResultSchema.safeParse({
        ...html,
        source: { ...html.source, layerTree: { ...html.source.layerTree, root: { ...webRoot, strokes: Array(CANDIDATE_LIMITS.maxPaints + 1).fill(webStroke) } } },
      }).success).toBe(false)
      expect(CandidateTurnResultSchema.safeParse({
        ...html,
        source: { ...html.source, layerTree: { ...html.source.layerTree, root: { ...webRoot, effects: Array(CANDIDATE_LIMITS.maxEffects + 1).fill(webEffect) } } },
      }).success).toBe(false)

      expect(CandidateTurnResultSchema.safeParse({ ...html, source: { ...html.source, layerTree: layerTreeWithChildren(CANDIDATE_LIMITS.maxNodes - 1) } }).success).toBe(true)
      expect(CandidateTurnResultSchema.safeParse({ ...html, source: { ...html.source, layerTree: deepLayerTree(CANDIDATE_LIMITS.maxTreeDepth) } }).success).toBe(true)

      const sourceEntries = Array.from({ length: CANDIDATE_LIMITS.maxNodes }, (_, index) => ({ candidateElementId: `element-${index}`, normalizedPaths: [[0]] }))
      expect(HtmlCandidateSourceMapSchema.safeParse({ schemaVersion: 1, entries: sourceEntries }).success).toBe(true)
      expect(HtmlCandidateSourceMapSchema.safeParse({ schemaVersion: 1, entries: [...sourceEntries, { candidateElementId: 'element-over', normalizedPaths: [[0]] }] }).success).toBe(false)
      const decisionEntries = Array.from({ length: CANDIDATE_LIMITS.maxNodes }, (_, index) => ({ candidateElementId: `element-${index}`, evidenceIds: [], materialRefs: [] }))
      expect(CandidateDecisionManifestSchema.safeParse({ schemaVersion: 1, entries: decisionEntries }).success).toBe(true)
      expect(CandidateDecisionManifestSchema.safeParse({ schemaVersion: 1, entries: [...decisionEntries, { candidateElementId: 'element-over', evidenceIds: [], materialRefs: [] }] }).success).toBe(false)

      const declaredIds = sourceEntries.map(({ candidateElementId }) => candidateElementId)
      expect(CandidateTurnResultSchema.safeParse({
        ...html,
        source: { ...html.source, declaredCandidateElementIds: declaredIds, sourceMap: { schemaVersion: 1, entries: sourceEntries } },
        decisionManifest: { schemaVersion: 1, entries: decisionEntries },
      }).success).toBe(true)

      const nodes = [
        frameNode(),
        ...Array.from({ length: CANDIDATE_LIMITS.maxNodes - 1 }, (_, index) => ({
          id: `rectangle-${index}`, parentId: 'root', decisionId: `decision-${index}`, kind: 'rectangle',
          name: `Rectangle ${index}`, geometry: geometry(),
        })),
      ]
      expect(NativeCandidateProgramSchema.safeParse({ schemaVersion: 1, rootId: 'root', nodes }).success).toBe(true)
      expect(NativeCandidateProgramSchema.safeParse({
        schemaVersion: 1,
        rootId: 'root',
        nodes: [...nodes, { id: 'rectangle-over', parentId: 'root', decisionId: 'decision-over', kind: 'rectangle', name: 'Over', geometry: geometry() }],
      }).success).toBe(false)
    }), { numRuns: 1 })
  })

  it('rejects every required aggregate immediately below its minimum', () => {
    fc.assert(fc.property(fc.constantFrom('program', 'declared', 'source-entry', 'path', 'decision'), (aggregate) => {
      const html = htmlCompleteResult()
      switch (aggregate) {
        case 'program':
          expect(NativeCandidateProgramSchema.safeParse({ schemaVersion: 1, rootId: 'root', nodes: [] }).success).toBe(false)
          break
        case 'declared':
          expect(CandidateTurnResultSchema.safeParse({ ...html, source: { ...html.source, declaredCandidateElementIds: [] } }).success).toBe(false)
          break
        case 'source-entry':
          expect(HtmlCandidateSourceMapSchema.safeParse({ schemaVersion: 1, entries: [] }).success).toBe(false)
          break
        case 'path':
          expect(HtmlCandidateSourceMapSchema.safeParse({ schemaVersion: 1, entries: [{ candidateElementId: 'root', normalizedPaths: [[]] }] }).success).toBe(false)
          expect(HtmlCandidateSourceMapSchema.safeParse({ schemaVersion: 1, entries: [{ candidateElementId: 'root', normalizedPaths: [] }] }).success).toBe(false)
          break
        case 'decision':
          expect(CandidateDecisionManifestSchema.safeParse({ schemaVersion: 1, entries: [] }).success).toBe(false)
          break
      }
    }))
  })

  it('bounds every imported layer-tree number, string, node count, and depth', () => {
    fc.assert(fc.property(fc.constantFrom(Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY), (value) => {
      const html = htmlCompleteResult()
      const root = html.source.layerTree.root
      expect(CandidateTurnResultSchema.safeParse({
        ...html,
        source: { ...html.source, layerTree: { ...html.source.layerTree, root: { ...root, rect: { ...root.rect, x: value } } } },
      }).success).toBe(false)
      expect(CandidateTurnResultSchema.safeParse({
        ...html,
        source: {
          ...html.source,
          layerTree: {
            ...html.source.layerTree,
            root: {
              ...root,
              strokes: [{ color: { r: 0, g: 0, b: 0, a: 1 }, weight: value }],
              effects: [{ type: 'drop-shadow', color: { r: 0, g: 0, b: 0, a: 1 }, offset: { x: 0, y: 0 }, blur: value, spread: 0 }],
            },
          },
        },
      }).success).toBe(false)
      expect(CandidateTurnResultSchema.safeParse({
        ...html,
        source: { ...html.source, layerTree: { ...html.source.layerTree, root: { ...root, rect: { ...root.rect, x: CANDIDATE_LIMITS.maxGeometryMagnitude + 1 } } } },
      }).success).toBe(false)
      expect(CandidateTurnResultSchema.safeParse({
        ...html,
        source: { ...html.source, layerTree: { ...html.source.layerTree, root: { ...root, name: 'x'.repeat(CANDIDATE_LIMITS.maxStringLength + 1) } } },
      }).success).toBe(false)
      expect(CandidateTurnResultSchema.safeParse({
        ...html,
        source: { ...html.source, layerTree: layerTreeWithChildren(CANDIDATE_LIMITS.maxNodes) },
      }).success).toBe(false)
      expect(CandidateTurnResultSchema.safeParse({
        ...html,
        source: { ...html.source, layerTree: deepLayerTree(CANDIDATE_LIMITS.maxTreeDepth + 1) },
      }).success).toBe(false)
    }))
  })

  it('rejects paths and trees immediately past depth bounds', () => {
    fc.assert(fc.property(fc.integer({ min: 0, max: 3 }), (offset) => {
      const html = htmlCompleteResult()
      expect(CandidateTurnResultSchema.safeParse({
        ...html,
        source: {
          ...html.source,
          sourceMap: {
            schemaVersion: 1,
            entries: [{ candidateElementId: 'root', normalizedPaths: [Array(CANDIDATE_LIMITS.maxPathDepth + 1 + offset).fill(0)] }],
          },
        },
      }).success).toBe(false)

      const count = CANDIDATE_LIMITS.maxTreeDepth + 1 + offset
      expect(NativeCandidateProgramSchema.safeParse(nativeChain(CANDIDATE_LIMITS.maxTreeDepth)).success).toBe(true)
      expect(NativeCandidateProgramSchema.safeParse(nativeChain(count)).success).toBe(false)
    }))
  })

  it('rejects duplicate candidate element IDs in every declared set', () => {
    fc.assert(fc.property(wireToken(), (suffix) => {
      const duplicate = `element-${suffix}`
      const html = htmlCompleteResult()
      expect(CandidateTurnResultSchema.safeParse({
        ...html,
        source: { ...html.source, declaredCandidateElementIds: [duplicate, duplicate] },
      }).success).toBe(false)
      expect(CandidateTurnResultSchema.safeParse({
        ...html,
        source: {
          ...html.source,
          sourceMap: { schemaVersion: 1, entries: [
            { candidateElementId: duplicate, normalizedPaths: [[0]] },
            { candidateElementId: duplicate, normalizedPaths: [[1]] },
          ] },
        },
      }).success).toBe(false)
      const native = nativeCompleteResult()
      expect(NativeCandidateProgramSchema.safeParse({
        ...native.source.program,
        nodes: [native.source.program.nodes[0], native.source.program.nodes[0]],
      }).success).toBe(false)
    }))
  })

  it('rejects every unauthorized evidence or material reference', () => {
    fc.assert(fc.property(wireToken(), fc.boolean(), (suffix, mutateEvidence) => {
      const schema = createCandidateTurnResultSchema({
        authorizedEvidenceIds: ['evidence-1'], authorizedMaterialRefs: ['paint-1'],
      })
      const result = nativeCompleteResult()
      const entry = result.decisionManifest.entries[0]!
      const changed = {
        ...result,
        decisionManifest: { schemaVersion: 1, entries: [{
          ...entry,
          evidenceIds: mutateEvidence ? [`unknown-${suffix}`] : entry.evidenceIds,
          materialRefs: mutateEvidence ? entry.materialRefs : [`unknown-${suffix}`],
        }] },
      }
      expect(schema.safeParse(changed).success).toBe(false)
    }))
  })

  it('rejects every non-finite geometry number', () => {
    fc.assert(fc.property(fc.constantFrom(Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY), fc.constantFrom('x', 'y', 'width', 'height', 'rotation'), (value, field) => {
      const result = nativeCompleteResult()
      expect(NativeCandidateProgramSchema.safeParse({
        ...result.source.program,
        nodes: [{ ...result.source.program.nodes[0]!, geometry: { ...result.source.program.nodes[0]!.geometry, [field]: value } }],
      }).success).toBe(false)
    }))
  })

  it('rejects unknown executor, result, source, and program union members', () => {
    fc.assert(fc.property(wireToken(), (suffix) => {
      const html = htmlCompleteResult()
      const native = nativeCompleteResult()
      expect(CandidateTurnResultSchema.safeParse({ ...html, executorId: `executor-${suffix}` }).success).toBe(false)
      expect(CandidateTurnResultSchema.safeParse({ ...html, kind: `result-${suffix}` }).success).toBe(false)
      expect(CandidateTurnResultSchema.safeParse({ ...html, source: { ...html.source, kind: `source-${suffix}` } }).success).toBe(false)
      expect(NativeCandidateProgramSchema.safeParse({
        ...native.source.program,
        nodes: [{ ...native.source.program.nodes[0], kind: `node-${suffix}` }],
      }).success).toBe(false)
    }))
  })
})

function wireToken() {
  return fc.stringMatching(/^[a-z][a-z0-9-]{0,15}$/)
}

function hash() {
  return fc.array(fc.constantFrom(...'0123456789abcdef'), { minLength: 64, maxLength: 64 }).map((value) => value.join(''))
}

function geometry(overrides: Record<string, unknown> = {}) {
  return { x: 0, y: 0, width: 100, height: 100, rotation: 0, ...overrides }
}

function solidPaint(red: number) {
  return { kind: 'solid', color: { r: red, g: 0, b: 0, a: 1 } }
}

function linearGradient(options: { angle?: number; lastPosition?: number; stopCount?: number } = {}) {
  const stopCount = options.stopCount ?? 2
  return {
    kind: 'linear-gradient',
    angle: options.angle ?? 0,
    stops: Array.from({ length: stopCount }, (_, index) => ({
      position: index === stopCount - 1 && options.lastPosition !== undefined
        ? options.lastPosition
        : (stopCount === 1 ? 0 : index / (stopCount - 1)),
      color: { r: 0, g: 0, b: 0, a: 1 },
    })),
  }
}

function shadowEffect(overrides: Record<string, unknown> = {}) {
  return {
    kind: 'drop-shadow', offsetX: 0, offsetY: 0, blur: 1, spread: 0,
    color: { r: 0, g: 0, b: 0, a: 1 }, ...overrides,
  }
}

function gridLayout(overrides: Record<string, unknown> = {}) {
  return { kind: 'grid', columns: 1, rows: 1, columnGap: 0, rowGap: 0, ...overrides }
}

function frameNode(overrides: Record<string, unknown> = {}) {
  return {
    id: 'root', parentId: null, decisionId: 'decision-root', kind: 'frame', name: 'Root',
    geometry: geometry(), fixedArtboard: true, layout: { kind: 'freeform' }, ...overrides,
  }
}

function textNode(typographyOverrides: Record<string, unknown> = {}) {
  return {
    id: 'text', parentId: 'root', decisionId: 'decision-text', kind: 'text', name: 'Text',
    geometry: geometry(), characters: 'Hello',
    typography: {
      fontFamily: 'Inter', fontSize: 16, fontWeight: 400, fontStyle: 'normal',
      lineHeight: 20, letterSpacing: 0, textAlign: 'left', ...typographyOverrides,
    },
  }
}

function browserRender(overrides: Record<string, unknown> = {}) {
  return {
    artifactId: 'render-1', artifactHash: HASH, mimeType: 'image/png',
    byteLength: 128, width: 320, height: 200, ...overrides,
  }
}

function nativeChain(count: number) {
  return {
    schemaVersion: 1,
    rootId: 'node-0',
    nodes: Array.from({ length: count }, (_, index) => ({
      id: `node-${index}`,
      parentId: index === 0 ? null : `node-${index - 1}`,
      decisionId: `decision-${index}`,
      kind: 'frame',
      name: `Node ${index}`,
      geometry: { x: 0, y: 0, width: 1, height: 1, rotation: 0 },
      fixedArtboard: index === 0,
      layout: { kind: 'freeform' },
    })),
  }
}

function generateRequest() {
  return {
    schemaVersion: 1,
    workspaceId: 'workspace-1',
    runId: 'run-1',
    candidateRunId: 'candidate-run-1',
    idempotencyKey: 'idem-1',
    clientTraceId: 'trace-1',
    planArtifactId: 'artifact-1',
    planArtifactHash: HASH,
    expectedPlanHash: HASH,
  }
}

function htmlCompleteResult() {
  return {
    schemaVersion: 1,
    kind: 'complete' as const,
    executorId: 'html-css-v1' as const,
    source: {
      kind: 'html-css-v1' as const,
      declaredCandidateElementIds: ['root'],
      sanitizedDocument: '<main data-glaze-node-id="root">Hello</main>',
      documentHash: HASH,
      layerTree: {
        root: {
          kind: 'frame' as const,
          name: 'Root',
          rect: { x: 0, y: 0, width: 320, height: 200 },
          opacity: 1,
          fills: [],
          cornerRadius: 0,
          children: [],
        },
        assets: [],
      },
      sourceMap: { schemaVersion: 1, entries: [{ candidateElementId: 'root', normalizedPaths: [[0]] }] },
      browserRender: {
        artifactId: 'render-1', artifactHash: HASH, mimeType: 'image/png' as const,
        byteLength: 128, width: 320, height: 200,
      },
      hydratedRenderInputHash: HASH,
      warnings: [],
    },
    decisionManifest: {
      schemaVersion: 1,
      entries: [{ candidateElementId: 'root', evidenceIds: ['evidence-1'], materialRefs: ['paint-1'] }],
    },
    usage: { schemaVersion: 1, inputTokens: 10, outputTokens: 5, totalTokens: 15 },
    traceId: 'trace-1',
  }
}

function nativeCompleteResult() {
  return {
    schemaVersion: 1,
    kind: 'complete' as const,
    executorId: 'native-dsl-v1' as const,
    source: {
      kind: 'native-dsl-v1' as const,
      program: {
        schemaVersion: 1,
        rootId: 'root',
        nodes: [{
          id: 'root', parentId: null, decisionId: 'decision-root', kind: 'frame' as const, name: 'Root',
          geometry: { x: 0, y: 0, width: 320, height: 200, rotation: 0 },
          fixedArtboard: true,
          layout: { kind: 'freeform' as const },
        }],
      },
      programHash: HASH,
    },
    decisionManifest: {
      schemaVersion: 1,
      entries: [{ candidateElementId: 'root', evidenceIds: ['evidence-1'], materialRefs: ['paint-1'] }],
    },
    usage: { schemaVersion: 1, inputTokens: 10, outputTokens: 5, totalTokens: 15 },
    traceId: 'trace-1',
  }
}

function layerTreeWithChildren(childCount: number) {
  return {
    root: {
      kind: 'frame' as const,
      name: 'Root',
      rect: { x: 0, y: 0, width: 100, height: 100 },
      children: Array.from({ length: childCount }, (_, index) => ({
        kind: 'rect' as const,
        name: `Rect ${index}`,
        rect: { x: 0, y: 0, width: 1, height: 1 },
      })),
    },
    assets: [],
  }
}

function deepLayerTree(depth: number) {
  let node: Record<string, unknown> = {
    kind: 'rect', name: 'Leaf', rect: { x: 0, y: 0, width: 1, height: 1 },
  }
  for (let index = 1; index < depth; index += 1) {
    node = {
      kind: 'frame', name: `Frame ${index}`, rect: { x: 0, y: 0, width: 1, height: 1 }, children: [node],
    }
  }
  return { root: node, assets: [] }
}
