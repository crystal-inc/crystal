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

function boundaryProperty<T>(name: string, arbitrary: fc.Arbitrary<T>, assertion: (value: T) => void) {
  return {
    name,
    check: () => fc.assert(fc.property(arbitrary, assertion), { numRuns: 1 }),
  }
}

describe('candidate wire invariants', () => {
  it('canonically roundtrips every valid executor result', () => {
    fc.assert(fc.property(fc.constantFrom(htmlCompleteResult(), nativeCompleteResult()), (input) => {
      const parsed = CandidateTurnResultSchema.parse(input)
      expect(CandidateTurnResultSchema.parse(JSON.parse(JSON.stringify(parsed)))).toEqual(parsed)
    }))
  })

  it('canonicalizes every permutation of unique candidate assets identically', () => {
    fc.assert(fc.property(
      fc.uniqueArray(wireToken(), { minLength: 2, maxLength: 8 }),
      fc.nat(7),
      (assetIds, offset) => {
        const html = htmlCompleteResult()
        const assets = assetIds.map((id) => ({ id, dataUrl: `data:,${id}` }))
        const pivot = offset % assets.length
        const reordered = [...assets.slice(pivot), ...assets.slice(0, pivot)].reverse()
        const withAssets = (inputAssets: typeof assets) => ({
          ...html,
          source: {
            ...html.source,
            layerTree: { ...html.source.layerTree, assets: inputAssets },
          },
        })

        expect(CandidateTurnResultSchema.parse(withAssets(assets))).toEqual(
          CandidateTurnResultSchema.parse(withAssets(reordered)),
        )
      },
    ))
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

  it.each([
    boundaryProperty('geometry-coordinate', fc.constant({
      lower: -CANDIDATE_LIMITS.maxGeometryMagnitude,
      below: -CANDIDATE_LIMITS.maxGeometryMagnitude - 1,
      upper: CANDIDATE_LIMITS.maxGeometryMagnitude,
      above: CANDIDATE_LIMITS.maxGeometryMagnitude + 1,
    }), ({ lower, below, upper, above }) => {
      expect(NativeCandidateGeometrySchema.safeParse({ ...geometry(), x: lower }).success).toBe(true)
      expect(NativeCandidateGeometrySchema.safeParse({ ...geometry(), x: below }).success).toBe(false)
      expect(NativeCandidateGeometrySchema.safeParse({ ...geometry(), x: upper }).success).toBe(true)
      expect(NativeCandidateGeometrySchema.safeParse({ ...geometry(), x: above }).success).toBe(false)
    }),
    boundaryProperty('geometry-length', fc.constant({
      lower: Number.MIN_VALUE,
      below: 0,
      upper: CANDIDATE_LIMITS.maxGeometryMagnitude,
      above: CANDIDATE_LIMITS.maxGeometryMagnitude + 1,
    }), ({ lower, below, upper, above }) => {
      expect(NativeCandidateGeometrySchema.safeParse({ ...geometry(), width: lower }).success).toBe(true)
      expect(NativeCandidateGeometrySchema.safeParse({ ...geometry(), width: below }).success).toBe(false)
      expect(NativeCandidateGeometrySchema.safeParse({ ...geometry(), width: upper }).success).toBe(true)
      expect(NativeCandidateGeometrySchema.safeParse({ ...geometry(), width: above }).success).toBe(false)
    }),
    boundaryProperty('rotation', fc.constant({
      lower: -CANDIDATE_LIMITS.maxAngleMagnitude,
      below: -CANDIDATE_LIMITS.maxAngleMagnitude - 1,
      upper: CANDIDATE_LIMITS.maxAngleMagnitude,
      above: CANDIDATE_LIMITS.maxAngleMagnitude + 1,
    }), ({ lower, below, upper, above }) => {
      expect(NativeCandidateGeometrySchema.safeParse({ ...geometry(), rotation: lower }).success).toBe(true)
      expect(NativeCandidateGeometrySchema.safeParse({ ...geometry(), rotation: below }).success).toBe(false)
      expect(NativeCandidateGeometrySchema.safeParse({ ...geometry(), rotation: upper }).success).toBe(true)
      expect(NativeCandidateGeometrySchema.safeParse({ ...geometry(), rotation: above }).success).toBe(false)
    }),
    boundaryProperty('unit-scalar', fc.constant({
      lower: CANDIDATE_LIMITS.minNormalizedScalar,
      below: -Number.EPSILON,
      upper: CANDIDATE_LIMITS.maxNormalizedScalar,
      above: CANDIDATE_LIMITS.maxNormalizedScalar + Number.EPSILON,
    }), ({ lower, below, upper, above }) => {
      expect(NativeCandidatePaintSchema.safeParse(solidPaint(lower)).success).toBe(true)
      expect(NativeCandidatePaintSchema.safeParse(solidPaint(below)).success).toBe(false)
      expect(NativeCandidatePaintSchema.safeParse(solidPaint(upper)).success).toBe(true)
      expect(NativeCandidatePaintSchema.safeParse(solidPaint(above)).success).toBe(false)
    }),
    boundaryProperty('opacity', fc.constant({
      lower: CANDIDATE_LIMITS.minNormalizedScalar,
      below: -Number.EPSILON,
      upper: CANDIDATE_LIMITS.maxNormalizedScalar,
      above: CANDIDATE_LIMITS.maxNormalizedScalar + Number.EPSILON,
    }), ({ lower, below, upper, above }) => {
      expect(NativeCandidateNodeSchema.safeParse(frameNode({ opacity: lower })).success).toBe(true)
      expect(NativeCandidateNodeSchema.safeParse(frameNode({ opacity: below })).success).toBe(false)
      expect(NativeCandidateNodeSchema.safeParse(frameNode({ opacity: upper })).success).toBe(true)
      expect(NativeCandidateNodeSchema.safeParse(frameNode({ opacity: above })).success).toBe(false)
    }),
    boundaryProperty('gradient-angle', fc.constant({
      lower: -CANDIDATE_LIMITS.maxAngleMagnitude,
      below: -CANDIDATE_LIMITS.maxAngleMagnitude - 1,
      upper: CANDIDATE_LIMITS.maxAngleMagnitude,
      above: CANDIDATE_LIMITS.maxAngleMagnitude + 1,
    }), ({ lower, below, upper, above }) => {
      expect(NativeCandidatePaintSchema.safeParse(linearGradient({ angle: lower })).success).toBe(true)
      expect(NativeCandidatePaintSchema.safeParse(linearGradient({ angle: below })).success).toBe(false)
      expect(NativeCandidatePaintSchema.safeParse(linearGradient({ angle: upper })).success).toBe(true)
      expect(NativeCandidatePaintSchema.safeParse(linearGradient({ angle: above })).success).toBe(false)
    }),
    boundaryProperty('gradient-stop', fc.constant({
      lower: CANDIDATE_LIMITS.minNormalizedScalar,
      below: -Number.EPSILON,
      upper: CANDIDATE_LIMITS.maxNormalizedScalar,
      above: CANDIDATE_LIMITS.maxNormalizedScalar + Number.EPSILON,
    }), ({ lower, below, upper, above }) => {
      expect(NativeCandidatePaintSchema.safeParse(linearGradient({ lastPosition: lower })).success).toBe(true)
      expect(NativeCandidatePaintSchema.safeParse(linearGradient({ lastPosition: below })).success).toBe(false)
      expect(NativeCandidatePaintSchema.safeParse(linearGradient({ lastPosition: upper })).success).toBe(true)
      expect(NativeCandidatePaintSchema.safeParse(linearGradient({ lastPosition: above })).success).toBe(false)
    }),
    boundaryProperty('stroke-width', fc.constant({
      lower: 0,
      below: -Number.EPSILON,
      upper: CANDIDATE_LIMITS.maxGeometryMagnitude,
      above: CANDIDATE_LIMITS.maxGeometryMagnitude + 1,
    }), ({ lower, below, upper, above }) => {
      const withWidth = (width: number) => frameNode({ strokes: [{ width, alignment: 'inside', paint: solidPaint(1) }] })
      expect(NativeCandidateNodeSchema.safeParse(withWidth(lower)).success).toBe(true)
      expect(NativeCandidateNodeSchema.safeParse(withWidth(below)).success).toBe(false)
      expect(NativeCandidateNodeSchema.safeParse(withWidth(upper)).success).toBe(true)
      expect(NativeCandidateNodeSchema.safeParse(withWidth(above)).success).toBe(false)
    }),
    boundaryProperty('radii', fc.constant({
      lower: 0,
      below: -Number.EPSILON,
      upper: CANDIDATE_LIMITS.maxGeometryMagnitude,
      above: CANDIDATE_LIMITS.maxGeometryMagnitude + 1,
    }), ({ lower, below, upper, above }) => {
      expect(NativeCandidateNodeSchema.safeParse(frameNode({ radii: lower })).success).toBe(true)
      expect(NativeCandidateNodeSchema.safeParse(frameNode({ radii: below })).success).toBe(false)
      expect(NativeCandidateNodeSchema.safeParse(frameNode({ radii: upper })).success).toBe(true)
      expect(NativeCandidateNodeSchema.safeParse(frameNode({ radii: above })).success).toBe(false)
    }),
    boundaryProperty('effect-coordinate', fc.constant({
      lower: -CANDIDATE_LIMITS.maxGeometryMagnitude,
      below: -CANDIDATE_LIMITS.maxGeometryMagnitude - 1,
      upper: CANDIDATE_LIMITS.maxGeometryMagnitude,
      above: CANDIDATE_LIMITS.maxGeometryMagnitude + 1,
    }), ({ lower, below, upper, above }) => {
      expect(NativeCandidateEffectSchema.safeParse(shadowEffect({ offsetX: lower })).success).toBe(true)
      expect(NativeCandidateEffectSchema.safeParse(shadowEffect({ offsetX: below })).success).toBe(false)
      expect(NativeCandidateEffectSchema.safeParse(shadowEffect({ offsetX: upper })).success).toBe(true)
      expect(NativeCandidateEffectSchema.safeParse(shadowEffect({ offsetX: above })).success).toBe(false)
    }),
    boundaryProperty('effect-radius', fc.constant({
      lower: 0,
      below: -Number.EPSILON,
      upper: CANDIDATE_LIMITS.maxGeometryMagnitude,
      above: CANDIDATE_LIMITS.maxGeometryMagnitude + 1,
    }), ({ lower, below, upper, above }) => {
      const withRadius = (radius: number) => ({ kind: 'blur', radius })
      expect(NativeCandidateEffectSchema.safeParse(withRadius(lower)).success).toBe(true)
      expect(NativeCandidateEffectSchema.safeParse(withRadius(below)).success).toBe(false)
      expect(NativeCandidateEffectSchema.safeParse(withRadius(upper)).success).toBe(true)
      expect(NativeCandidateEffectSchema.safeParse(withRadius(above)).success).toBe(false)
    }),
    boundaryProperty('grid-columns', fc.constant({
      lower: 1,
      below: 0,
      upper: CANDIDATE_LIMITS.maxGridTracks,
      above: CANDIDATE_LIMITS.maxGridTracks + 1,
    }), ({ lower, below, upper, above }) => {
      expect(NativeCandidateLayoutSchema.safeParse(gridLayout({ columns: lower })).success).toBe(true)
      expect(NativeCandidateLayoutSchema.safeParse(gridLayout({ columns: below })).success).toBe(false)
      expect(NativeCandidateLayoutSchema.safeParse(gridLayout({ columns: upper })).success).toBe(true)
      expect(NativeCandidateLayoutSchema.safeParse(gridLayout({ columns: above })).success).toBe(false)
    }),
    boundaryProperty('grid-rows', fc.constant({
      lower: 1,
      below: 0,
      upper: CANDIDATE_LIMITS.maxGridTracks,
      above: CANDIDATE_LIMITS.maxGridTracks + 1,
    }), ({ lower, below, upper, above }) => {
      expect(NativeCandidateLayoutSchema.safeParse(gridLayout({ rows: lower })).success).toBe(true)
      expect(NativeCandidateLayoutSchema.safeParse(gridLayout({ rows: below })).success).toBe(false)
      expect(NativeCandidateLayoutSchema.safeParse(gridLayout({ rows: upper })).success).toBe(true)
      expect(NativeCandidateLayoutSchema.safeParse(gridLayout({ rows: above })).success).toBe(false)
    }),
    boundaryProperty('layout-gap', fc.constant({
      lower: 0,
      below: -Number.EPSILON,
      upper: CANDIDATE_LIMITS.maxGeometryMagnitude,
      above: CANDIDATE_LIMITS.maxGeometryMagnitude + 1,
    }), ({ lower, below, upper, above }) => {
      expect(NativeCandidateLayoutSchema.safeParse(gridLayout({ columnGap: lower, rowGap: lower })).success).toBe(true)
      expect(NativeCandidateLayoutSchema.safeParse(gridLayout({ rowGap: below })).success).toBe(false)
      expect(NativeCandidateLayoutSchema.safeParse(gridLayout({ columnGap: upper, rowGap: upper })).success).toBe(true)
      expect(NativeCandidateLayoutSchema.safeParse(gridLayout({ columnGap: above })).success).toBe(false)
    }),
    boundaryProperty('font-weight', fc.constant({
      lower: CANDIDATE_LIMITS.minFontWeight,
      below: CANDIDATE_LIMITS.minFontWeight - 1,
      upper: CANDIDATE_LIMITS.maxFontWeight,
      above: CANDIDATE_LIMITS.maxFontWeight + 1,
    }), ({ lower, below, upper, above }) => {
      expect(NativeCandidateNodeSchema.safeParse(textNode({ fontWeight: lower })).success).toBe(true)
      expect(NativeCandidateNodeSchema.safeParse(textNode({ fontWeight: below })).success).toBe(false)
      expect(NativeCandidateNodeSchema.safeParse(textNode({ fontWeight: upper })).success).toBe(true)
      expect(NativeCandidateNodeSchema.safeParse(textNode({ fontWeight: above })).success).toBe(false)
    }),
    boundaryProperty('typography-length', fc.constant({
      lower: Number.MIN_VALUE,
      below: 0,
      upper: CANDIDATE_LIMITS.maxGeometryMagnitude,
      above: CANDIDATE_LIMITS.maxGeometryMagnitude + 1,
    }), ({ lower, below, upper, above }) => {
      expect(NativeCandidateNodeSchema.safeParse(textNode({ fontSize: lower, lineHeight: lower })).success).toBe(true)
      expect(NativeCandidateNodeSchema.safeParse(textNode({ lineHeight: below })).success).toBe(false)
      expect(NativeCandidateNodeSchema.safeParse(textNode({ fontSize: upper, lineHeight: upper })).success).toBe(true)
      expect(NativeCandidateNodeSchema.safeParse(textNode({ fontSize: above })).success).toBe(false)
    }),
    boundaryProperty('typography-spacing', fc.constant({
      lower: -CANDIDATE_LIMITS.maxGeometryMagnitude,
      below: -CANDIDATE_LIMITS.maxGeometryMagnitude - 1,
      upper: CANDIDATE_LIMITS.maxGeometryMagnitude,
      above: CANDIDATE_LIMITS.maxGeometryMagnitude + 1,
    }), ({ lower, below, upper, above }) => {
      expect(NativeCandidateNodeSchema.safeParse(textNode({ letterSpacing: lower })).success).toBe(true)
      expect(NativeCandidateNodeSchema.safeParse(textNode({ letterSpacing: below })).success).toBe(false)
      expect(NativeCandidateNodeSchema.safeParse(textNode({ letterSpacing: upper })).success).toBe(true)
      expect(NativeCandidateNodeSchema.safeParse(textNode({ letterSpacing: above })).success).toBe(false)
    }),
    boundaryProperty('browser-bytes', fc.constant({
      lower: 1,
      below: 0,
      upper: CANDIDATE_LIMITS.maxBrowserRenderBytes,
      above: CANDIDATE_LIMITS.maxBrowserRenderBytes + 1,
    }), ({ lower, below, upper, above }) => {
      expect(CandidateBrowserRenderSchema.safeParse(browserRender({ byteLength: lower })).success).toBe(true)
      expect(CandidateBrowserRenderSchema.safeParse(browserRender({ byteLength: below })).success).toBe(false)
      expect(CandidateBrowserRenderSchema.safeParse(browserRender({ byteLength: upper })).success).toBe(true)
      expect(CandidateBrowserRenderSchema.safeParse(browserRender({ byteLength: above })).success).toBe(false)
    }),
    boundaryProperty('browser-width', fc.constant({
      lower: Number.MIN_VALUE,
      below: 0,
      upper: CANDIDATE_LIMITS.maxGeometryMagnitude,
      above: CANDIDATE_LIMITS.maxGeometryMagnitude + 1,
    }), ({ lower, below, upper, above }) => {
      expect(CandidateBrowserRenderSchema.safeParse(browserRender({ width: lower, height: lower })).success).toBe(true)
      expect(CandidateBrowserRenderSchema.safeParse(browserRender({ width: below, height: below })).success).toBe(false)
      expect(CandidateBrowserRenderSchema.safeParse(browserRender({ width: upper, height: upper })).success).toBe(true)
      expect(CandidateBrowserRenderSchema.safeParse(browserRender({ width: above })).success).toBe(false)
      expect(CandidateBrowserRenderSchema.safeParse(browserRender({ height: above })).success).toBe(false)
    }),
    boundaryProperty('path-index', fc.constant({
      lower: 0,
      below: -1,
      upper: CANDIDATE_LIMITS.maxNodes - 1,
      above: CANDIDATE_LIMITS.maxNodes,
    }), ({ lower, below, upper, above }) => {
      const withIndex = (index: number) => ({ schemaVersion: 1, entries: [{ candidateElementId: 'root', normalizedPaths: [[index]] }] })
      expect(HtmlCandidateSourceMapSchema.safeParse(withIndex(lower)).success).toBe(true)
      expect(HtmlCandidateSourceMapSchema.safeParse(withIndex(below)).success).toBe(false)
      expect(HtmlCandidateSourceMapSchema.safeParse(withIndex(upper)).success).toBe(true)
      expect(HtmlCandidateSourceMapSchema.safeParse(withIndex(above)).success).toBe(false)
    }),
  ])('accepts the $name boundary and rejects its immediate predecessor or successor', ({ check }) => check())

  it.each([
    boundaryProperty('candidate-name', fc.constant({
      at: 'x'.repeat(CANDIDATE_LIMITS.maxStringLength),
      over: 'x'.repeat(CANDIDATE_LIMITS.maxStringLength + 1),
    }), ({ at, over }) => {
      expect(NativeCandidateNodeSchema.safeParse(frameNode({ name: at })).success).toBe(true)
      expect(NativeCandidateNodeSchema.safeParse(frameNode({ name: over })).success).toBe(false)
    }),
    boundaryProperty('document', fc.constant({
      lower: 'x',
      below: '',
      upper: 'x'.repeat(CANDIDATE_LIMITS.maxDocumentLength),
      above: 'x'.repeat(CANDIDATE_LIMITS.maxDocumentLength + 1),
    }), ({ lower, below, upper, above }) => {
      const html = htmlCompleteResult()
      const withDocument = (sanitizedDocument: string) => ({ ...html, source: { ...html.source, sanitizedDocument } })
      expect(CandidateTurnResultSchema.safeParse(withDocument(lower)).success).toBe(true)
      expect(CandidateTurnResultSchema.safeParse(withDocument(below)).success).toBe(false)
      expect(CandidateTurnResultSchema.safeParse(withDocument(upper)).success).toBe(true)
      expect(CandidateTurnResultSchema.safeParse(withDocument(above)).success).toBe(false)
    }),
    boundaryProperty('variable-property', fc.constant({
      lower: 'x',
      below: '',
      upper: 'x'.repeat(CANDIDATE_LIMITS.maxVariablePropertyLength),
      above: 'x'.repeat(CANDIDATE_LIMITS.maxVariablePropertyLength + 1),
    }), ({ lower, below, upper, above }) => {
      const withProperty = (property: string) => frameNode({ variableRefs: [{ property, variableRef: 'variable-1' }] })
      expect(NativeCandidateNodeSchema.safeParse(withProperty(lower)).success).toBe(true)
      expect(NativeCandidateNodeSchema.safeParse(withProperty(below)).success).toBe(false)
      expect(NativeCandidateNodeSchema.safeParse(withProperty(upper)).success).toBe(true)
      expect(NativeCandidateNodeSchema.safeParse(withProperty(above)).success).toBe(false)
    }),
    boundaryProperty('font-family', fc.constant({
      lower: 'x',
      below: '',
      upper: 'x'.repeat(CANDIDATE_LIMITS.maxFontFamilyLength),
      above: 'x'.repeat(CANDIDATE_LIMITS.maxFontFamilyLength + 1),
    }), ({ lower, below, upper, above }) => {
      expect(NativeCandidateNodeSchema.safeParse(textNode({ fontFamily: lower })).success).toBe(true)
      expect(NativeCandidateNodeSchema.safeParse(textNode({ fontFamily: below })).success).toBe(false)
      expect(NativeCandidateNodeSchema.safeParse(textNode({ fontFamily: upper })).success).toBe(true)
      expect(NativeCandidateNodeSchema.safeParse(textNode({ fontFamily: above })).success).toBe(false)
    }),
    boundaryProperty('warning-message', fc.constant({
      lower: 'x',
      below: '',
      upper: 'x'.repeat(CANDIDATE_LIMITS.maxWarningMessageLength),
      above: 'x'.repeat(CANDIDATE_LIMITS.maxWarningMessageLength + 1),
    }), ({ lower, below, upper, above }) => {
      const warning = (message: string) => ({ code: 'IMPORT_PARTIAL', message })
      expect(CandidateWarningSchema.safeParse(warning(lower)).success).toBe(true)
      expect(CandidateWarningSchema.safeParse(warning(below)).success).toBe(false)
      expect(CandidateWarningSchema.safeParse(warning(upper)).success).toBe(true)
      expect(CandidateWarningSchema.safeParse(warning(above)).success).toBe(false)
      expect(CandidateWarningSchema.safeParse({ code: 'FUTURE_WARNING', message: 'warning' }).success).toBe(false)
    }),
  ])('accepts the $name string boundary and rejects its immediate predecessor or successor', ({ check }) => check())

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
          id: `rectangle-${index}`, parentId: 'root', kind: 'rectangle',
          name: `Rectangle ${index}`, geometry: geometry(),
        })),
      ]
      expect(NativeCandidateProgramSchema.safeParse({ schemaVersion: 1, rootId: 'root', nodes }).success).toBe(true)
      expect(NativeCandidateProgramSchema.safeParse({
        schemaVersion: 1,
        rootId: 'root',
        nodes: [...nodes, { id: 'rectangle-over', parentId: 'root', kind: 'rectangle', name: 'Over', geometry: geometry() }],
      }).success).toBe(false)
    }), { numRuns: 1 })
  })

  it.each([
    boundaryProperty('program', fc.constant(undefined), () => {
      expect(NativeCandidateProgramSchema.safeParse({ schemaVersion: 1, rootId: 'root', nodes: [] }).success).toBe(false)
    }),
    boundaryProperty('declared', fc.constant(undefined), () => {
      const html = htmlCompleteResult()
      expect(CandidateTurnResultSchema.safeParse({ ...html, source: { ...html.source, declaredCandidateElementIds: [] } }).success).toBe(false)
    }),
    boundaryProperty('source-entry', fc.constant(undefined), () => {
      expect(HtmlCandidateSourceMapSchema.safeParse({ schemaVersion: 1, entries: [] }).success).toBe(false)
    }),
    boundaryProperty('path', fc.constant(undefined), () => {
      expect(HtmlCandidateSourceMapSchema.safeParse({ schemaVersion: 1, entries: [{ candidateElementId: 'root', normalizedPaths: [[]] }] }).success).toBe(false)
      expect(HtmlCandidateSourceMapSchema.safeParse({ schemaVersion: 1, entries: [{ candidateElementId: 'root', normalizedPaths: [] }] }).success).toBe(false)
    }),
    boundaryProperty('decision', fc.constant(undefined), () => {
      expect(CandidateDecisionManifestSchema.safeParse({ schemaVersion: 1, entries: [] }).success).toBe(false)
    }),
  ])('rejects the $name aggregate immediately below its minimum', ({ check }) => check())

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
    id: 'root', parentId: null, kind: 'frame', name: 'Root',
    geometry: geometry(), fixedArtboard: true, layout: { kind: 'freeform' }, ...overrides,
  }
}

function textNode(typographyOverrides: Record<string, unknown> = {}) {
  return {
    id: 'text', parentId: 'root', kind: 'text', name: 'Text',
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
          id: 'root', parentId: null, kind: 'frame' as const, name: 'Root',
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
