import { describe, expect, expectTypeOf, it } from 'vitest'
import type { AuthorizedCandidateTurnResult, CandidateTurnResult } from './candidate'
import {
  CANDIDATE_LIMITS,
  CancelCandidateRequestSchema,
  CancelCandidateResultSchema,
  CandidateExecutorIdSchema,
  CandidateTurnResultSchema,
  GenerateCandidateRequestSchema,
  NativeCandidateProgramSchema,
  createCandidateTurnResultSchema,
} from './candidate'

const HASH = 'a'.repeat(64)

describe('AI candidate transport', () => {
  it('keeps executor selection closed and server assigned', () => {
    expect(CandidateExecutorIdSchema.options).toEqual(['html-css-v1', 'native-dsl-v1'])
    expect(CandidateExecutorIdSchema.safeParse('future-executor').success).toBe(false)
    expect(GenerateCandidateRequestSchema.safeParse({ ...generateRequest(), executorId: 'html-css-v1' }).success).toBe(false)
  })

  it('accepts strict artifact-bound generation identity without provider inputs', () => {
    expect(GenerateCandidateRequestSchema.parse(generateRequest())).toEqual(generateRequest())
    for (const field of ['executorId', 'provider', 'model', 'brief', 'plan', 'html', 'credentials', 'messages']) {
      expect(GenerateCandidateRequestSchema.safeParse({ ...generateRequest(), [field]: 'forbidden' }).success).toBe(false)
    }
  })

  it('contracts workspace-scoped candidate cancellation', () => {
    const input = { schemaVersion: 1, workspaceId: 'workspace-1', runId: 'run-1', candidateRunId: 'candidate-run-1' }
    expect(CancelCandidateRequestSchema.parse(input)).toEqual(input)
    expect(CancelCandidateResultSchema.parse({ ...input, kind: 'cancelled' })).toEqual({ ...input, kind: 'cancelled' })
  })

  it('returns a bounded normalized HTML source without hydrated internals', () => {
    const result = htmlCompleteResult()
    expect(CandidateTurnResultSchema.parse(result)).toEqual(result)
    for (const field of ['hydratedDocument', 'hydratedHtml', 'providerPayload', 'credentials', 'editableMaterialSource']) {
      expect(CandidateTurnResultSchema.safeParse({ ...result, source: { ...result.source, [field]: 'forbidden' } }).success).toBe(false)
    }
    expect(CandidateTurnResultSchema.safeParse({
      ...result,
      source: { ...result.source, warnings: [{ code: 'FUTURE_WARNING', message: 'Unknown warning' }] },
    }).success).toBe(false)
  })

  it('requires HTML marker IDs, source-map IDs, and decisions to cover the same unique elements', () => {
    const result = htmlCompleteResult()
    expect(CandidateTurnResultSchema.safeParse({
      ...result,
      source: { ...result.source, declaredCandidateElementIds: ['root', 'root'] },
    }).success).toBe(false)
    expect(CandidateTurnResultSchema.safeParse({
      ...result,
      source: { ...result.source, sourceMap: { schemaVersion: 1, entries: [] } },
    }).success).toBe(false)
    expect(CandidateTurnResultSchema.safeParse({
      ...result,
      decisionManifest: { schemaVersion: 1, entries: [] },
    }).success).toBe(false)
  })

  it('resolves every HTML source-map path against the normalized layer tree', () => {
    const result = htmlCompleteResultWithChildren()
    expect(CandidateTurnResultSchema.safeParse(result).success).toBe(true)
    expect(CandidateTurnResultSchema.safeParse(withHtmlPaths(result, [[0, 0], [0, 2]])).success).toBe(false)
    expect(CandidateTurnResultSchema.safeParse(withHtmlPaths(result, [[0, 0, 0]])).success).toBe(false)
    expect(CandidateTurnResultSchema.safeParse(withHtmlPaths(result, [[1]])).success).toBe(false)
    expect(CandidateTurnResultSchema.safeParse(withHtmlPaths(result, [[]])).success).toBe(false)
  })

  it('rejects deeply hostile raw HTML trees without throwing', () => {
    const result = htmlCompleteResult()
    const input = { ...result, source: { ...result.source, layerTree: deepRawLayerTree(1_000) } }
    let parsed: ReturnType<typeof CandidateTurnResultSchema.safeParse> | undefined

    expect(() => { parsed = CandidateTurnResultSchema.safeParse(input) }).not.toThrow()
    expect(parsed?.success).toBe(false)
  })

  it('rejects wide raw HTML children and assets before visiting their elements', () => {
    const result = htmlCompleteResult()
    const hostileChildren = hostileArray(CANDIDATE_LIMITS.maxNodes + 1)
    const hostileAssets = hostileArray(CANDIDATE_LIMITS.maxNodes + 1)
    let childParsed: ReturnType<typeof CandidateTurnResultSchema.safeParse> | undefined
    let assetParsed: ReturnType<typeof CandidateTurnResultSchema.safeParse> | undefined

    expect(() => { childParsed = CandidateTurnResultSchema.safeParse({
      ...result,
      source: {
        ...result.source,
        layerTree: { root: { ...result.source.layerTree.root, children: hostileChildren }, assets: [] },
      },
    }) }).not.toThrow()
    expect(childParsed?.success).toBe(false)
    expect(() => { assetParsed = CandidateTurnResultSchema.safeParse({
      ...result,
      source: {
        ...result.source,
        layerTree: { root: result.source.layerTree.root, assets: hostileAssets },
      },
    }) }).not.toThrow()
    expect(assetParsed?.success).toBe(false)
  })

  it('rejects duplicate candidate asset IDs even when their data differs', () => {
    const result = htmlCompleteResult()

    expect(CandidateTurnResultSchema.safeParse({
      ...result,
      source: {
        ...result.source,
        layerTree: {
          ...result.source.layerTree,
          assets: [
            { id: 'asset-1', dataUrl: 'data:,first' },
            { id: 'asset-1', dataUrl: 'data:,second' },
          ],
        },
      },
    }).success).toBe(false)
  })

  it('canonicalizes unique candidate assets by ID without mutating their input order', () => {
    const result = htmlCompleteResult()
    const assets = [
      { id: 'asset-z', dataUrl: 'data:,last' },
      { id: 'asset-a', dataUrl: 'data:,first' },
    ]
    const reversedAssets = [...assets].reverse()
    const withAssets = (inputAssets: typeof assets) => ({
      ...result,
      source: {
        ...result.source,
        layerTree: { ...result.source.layerTree, assets: inputAssets },
      },
    })

    const parsed = CandidateTurnResultSchema.parse(withAssets(assets))
    const reversedParsed = CandidateTurnResultSchema.parse(withAssets(reversedAssets))

    expect(parsed).toEqual(reversedParsed)
    expect(parsed).toMatchObject({
      source: { layerTree: { assets: [{ id: 'asset-a' }, { id: 'asset-z' }] } },
    })
    expect(assets.map(({ id }) => id)).toEqual(['asset-z', 'asset-a'])
    expect(reversedAssets.map(({ id }) => id)).toEqual(['asset-a', 'asset-z'])
  })

  it('rejects unknown fields at every candidate HTML layer boundary', () => {
    const result = strictHtmlBoundaryResult()
    expect(CandidateTurnResultSchema.safeParse(result).success).toBe(true)
    const paths = [
      ['source', 'layerTree'],
      ['source', 'layerTree', 'root'],
      ['source', 'layerTree', 'root', 'rect'],
      ['source', 'layerTree', 'root', 'fills', 0],
      ['source', 'layerTree', 'root', 'fills', 0, 'color'],
      ['source', 'layerTree', 'root', 'strokes', 0],
      ['source', 'layerTree', 'root', 'strokes', 0, 'color'],
      ['source', 'layerTree', 'root', 'effects', 0],
      ['source', 'layerTree', 'root', 'effects', 0, 'color'],
      ['source', 'layerTree', 'root', 'effects', 0, 'offset'],
      ['source', 'layerTree', 'root', 'text'],
      ['source', 'layerTree', 'root', 'text', 'color'],
      ['source', 'layerTree', 'root', 'text', 'lineHeight'],
      ['source', 'layerTree', 'assets', 0],
    ] as const
    for (const path of paths) {
      expect(CandidateTurnResultSchema.safeParse(injectAtPath(result, path, 'unknownField', true)).success).toBe(false)
    }
    expect(CandidateTurnResultSchema.safeParse(injectAtPath(result, ['source', 'layerTree', 'root', 'cornerRadius'], 4, 1)).success).toBe(false)
  })

  it('enforces field-aware color, typography, and effect semantics for HTML candidates', () => {
    const result = strictHtmlBoundaryResult()
    const mutations = [
      injectAtPath(result, ['source', 'layerTree', 'root', 'fills', 0, 'color'], 'r', 1.01),
      injectAtPath(result, ['source', 'layerTree', 'root', 'text', 'color'], 'a', -0.01),
      injectAtPath(result, ['source', 'layerTree', 'root', 'text'], 'fontSize', 0),
      injectAtPath(result, ['source', 'layerTree', 'root', 'text', 'lineHeight'], 'value', -1),
      injectAtPath(result, ['source', 'layerTree', 'root', 'text'], 'fontWeight', CANDIDATE_LIMITS.maxFontWeight + 1),
      injectAtPath(result, ['source', 'layerTree', 'root', 'text'], 'fontWeight', 1.5),
      injectAtPath(result, ['source', 'layerTree', 'root'], 'opacity', -0.01),
      injectAtPath(result, ['source', 'layerTree', 'root', 'strokes', 0], 'weight', -1),
      injectAtPath(result, ['source', 'layerTree', 'root', 'effects', 0], 'blur', -1),
      injectAtPath(result, ['source', 'layerTree', 'root'], 'cornerRadius', -1),
      injectAtPath(result, ['source', 'layerTree', 'root', 'rect'], 'x', Number.POSITIVE_INFINITY),
      injectAtPath(result, ['source', 'layerTree', 'root', 'rect'], 'x', CANDIDATE_LIMITS.maxGeometryMagnitude + 1),
      injectAtPath(result, ['source', 'layerTree', 'root', 'text', 'letterSpacing'], 'value', CANDIDATE_LIMITS.maxGeometryMagnitude + 1),
    ]
    for (const mutation of mutations) expect(CandidateTurnResultSchema.safeParse(mutation).success).toBe(false)
  })

  it('returns native candidates as only a validated program and its hash', () => {
    const result = nativeCompleteResult()
    expect(CandidateTurnResultSchema.parse(result)).toEqual(result)
    expect(Object.keys(result.source).sort()).toEqual(['kind', 'program', 'programHash'])
    expect(CandidateTurnResultSchema.safeParse({
      ...result,
      source: { ...result.source, sanitizedDocument: '<main />' },
    }).success).toBe(false)
  })

  it('locks the native first-kernel capability profile without accepting future kinds', () => {
    const program = nativeCapabilityProgram()
    const parsed = NativeCandidateProgramSchema.parse(program)
    expect(NativeCandidateProgramSchema.parse(JSON.parse(JSON.stringify(parsed)))).toEqual(parsed)
    expect(new Set(parsed.nodes.map(({ kind }) => kind))).toEqual(new Set(['frame', 'rectangle', 'ellipse', 'text', 'image-placeholder']))
    expect(NativeCandidateProgramSchema.safeParse({
      ...program,
      nodes: [{ ...program.nodes[0], layout: { kind: 'flow', direction: 'horizontal', gap: 8, align: 'center', justify: 'space-between' } }, ...program.nodes.slice(1)],
    }).success).toBe(true)
    expect(NativeCandidateProgramSchema.safeParse({
      ...program,
      nodes: [{ ...program.nodes[0], layout: { kind: 'overlay' } }, ...program.nodes.slice(1)],
    }).success).toBe(true)
    expect(NativeCandidateProgramSchema.safeParse({
      ...program,
      nodes: [{ ...program.nodes[0], layout: { kind: 'masonry' } }],
    }).success).toBe(false)
    expect(NativeCandidateProgramSchema.safeParse({
      ...program,
      nodes: [{ ...program.nodes[1], kind: 'video' }],
    }).success).toBe(false)
    expect(NativeCandidateProgramSchema.safeParse({
      ...program,
      nodes: [{ ...program.nodes[1], kind: 'rect' }],
    }).success).toBe(false)
  })

  it('enforces unique acyclic native nodes with bounded finite geometry and depth', () => {
    const program = nativeCompleteResult().source.program
    expect(NativeCandidateProgramSchema.safeParse({ ...program, nodes: [...program.nodes, program.nodes[0]!] }).success).toBe(false)
    expect(NativeCandidateProgramSchema.safeParse({
      ...program,
      nodes: [{ ...program.nodes[0]!, geometry: { ...program.nodes[0]!.geometry, x: Number.POSITIVE_INFINITY } }],
    }).success).toBe(false)
    expect(NativeCandidateProgramSchema.safeParse(deepProgram(CANDIDATE_LIMITS.maxTreeDepth + 1)).success).toBe(false)
    expect(NativeCandidateProgramSchema.safeParse({
      ...program,
      nodes: [{ ...program.nodes[0]!, fixedArtboard: false }],
    }).success).toBe(false)
  })

  it('uses the native node ID as decision identity without a duplicate decision ID', () => {
    const program = nativeCompleteResult().source.program
    const nodes = program.nodes

    expect(NativeCandidateProgramSchema.safeParse({ ...program, nodes }).success).toBe(true)
    expect(NativeCandidateProgramSchema.safeParse({
      ...program,
      nodes: nodes.map((node) => ({ ...node, decisionId: `legacy-${node.id}` })),
    }).success).toBe(false)
  })

  it('authorizes every evidence and material reference at the trust boundary', () => {
    const schema = createCandidateTurnResultSchema({ authorizedEvidenceIds: ['evidence-1'], authorizedMaterialRefs: ['paint-1'] })
    const result = nativeCompleteResult()
    const authorized = schema.safeParse(result)
    expect(authorized.success).toBe(true)
    if (authorized.success) expectTypeOf(authorized.data).toMatchTypeOf<AuthorizedCandidateTurnResult>()
    expectTypeOf<CandidateTurnResult>().not.toMatchTypeOf<AuthorizedCandidateTurnResult>()

    expect(schema.safeParse(withDecisionRefs(result, ['unknown-evidence'], ['paint-1'])).success).toBe(false)
    expect(schema.safeParse(withDecisionRefs(result, ['evidence-1'], ['unknown-material'])).success).toBe(false)
    expect(schema.safeParse({
      ...result,
      source: {
        ...result.source,
        program: {
          ...result.source.program,
          nodes: [{ ...result.source.program.nodes[0]!, componentRef: 'unknown-component' }],
        },
      },
    }).success).toBe(false)
  })

  it('requires every native reference in the same node decision that uses it', () => {
    const result = nativeMaterialAuthorityResult()
    const schema = createCandidateTurnResultSchema({
      authorizedEvidenceIds: [],
      authorizedMaterialRefs: ['component-card', 'paint-brand', 'variable-space-2', 'image-hero'],
    })
    expect(schema.safeParse(result).success).toBe(true)

    const rootRefs = ['component-card', 'paint-brand', 'variable-space-2']
    for (const omittedRef of rootRefs) {
      expect(schema.safeParse(withNodeDecisionMaterialRefs(
        result,
        'root',
        rootRefs.filter((ref) => ref !== omittedRef),
      )).success).toBe(false)
    }
    expect(schema.safeParse(withNodeDecisionMaterialRefs(result, 'image', [])).success).toBe(false)

    const crossNodeOnly = withNodeDecisionMaterialRefs(
      withNodeDecisionMaterialRefs(result, 'root', ['paint-brand', 'variable-space-2']),
      'image',
      ['image-hero', 'component-card'],
    )
    expect(schema.safeParse(crossNodeOnly).success).toBe(false)
  })

  it('records a durably-started but unrecoverable provider call as a terminal outcome', () => {
    const result = {
      schemaVersion: 1,
      kind: 'outcome-unknown',
      code: 'OUTCOME_UNKNOWN',
      candidateRunId: 'candidate-run-1',
      traceId: 'trace-1',
    }
    expect(CandidateTurnResultSchema.parse(result)).toEqual(result)
    expect(CandidateTurnResultSchema.safeParse({ ...result, code: 'RETRYABLE_UNKNOWN' }).success).toBe(false)
  })
})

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

function nativeMaterialAuthorityResult() {
  const result = nativeCompleteResult()
  return {
    ...result,
    source: {
      ...result.source,
      program: {
        ...result.source.program,
        nodes: [
          {
            ...result.source.program.nodes[0]!,
            componentRef: 'component-card',
            materialRefs: ['paint-brand'],
            variableRefs: [{ property: 'gap', variableRef: 'variable-space-2' }],
          },
          {
            id: 'image',
            parentId: 'root',
            kind: 'image-placeholder' as const,
            name: 'Image',
            geometry: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
            materialRef: 'image-hero',
            fit: 'cover' as const,
          },
        ],
      },
    },
    decisionManifest: {
      schemaVersion: 1,
      entries: [
        { candidateElementId: 'root', evidenceIds: [], materialRefs: ['component-card', 'paint-brand', 'variable-space-2'] },
        { candidateElementId: 'image', evidenceIds: [], materialRefs: ['image-hero'] },
      ],
    },
  }
}

function htmlCompleteResultWithChildren() {
  const result = htmlCompleteResult()
  return {
    ...result,
    source: {
      ...result.source,
      layerTree: {
        root: {
          ...result.source.layerTree.root,
          children: [
            { kind: 'rect' as const, name: 'First', rect: { x: 0, y: 0, width: 100, height: 100 } },
            { kind: 'rect' as const, name: 'Second', rect: { x: 100, y: 0, width: 100, height: 100 } },
          ],
        },
        assets: [],
      },
      sourceMap: {
        schemaVersion: 1,
        entries: [{ candidateElementId: 'root', normalizedPaths: [[0, 0], [0, 1]] }],
      },
    },
  }
}

function withHtmlPaths(result: ReturnType<typeof htmlCompleteResultWithChildren>, normalizedPaths: number[][]) {
  return {
    ...result,
    source: {
      ...result.source,
      sourceMap: { schemaVersion: 1, entries: [{ candidateElementId: 'root', normalizedPaths }] },
    },
  }
}

function deepRawLayerTree(depth: number) {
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

function hostileArray(length: number): unknown[] {
  const items = new Array<unknown>(length)
  Object.defineProperty(items, 0, { get: () => { throw new Error('Traversed hostile collection') } })
  return items
}

function strictHtmlBoundaryResult() {
  const result = htmlCompleteResult()
  return {
    ...result,
    source: {
      ...result.source,
      layerTree: {
        root: {
          kind: 'text' as const,
          name: 'Text',
          rect: { x: 0, y: 0, width: 320, height: 80 },
          opacity: 1,
          fills: [{ type: 'solid' as const, color: { r: 0.2, g: 0.3, b: 0.4, a: 1 } }],
          strokes: [{ color: { r: 0, g: 0, b: 0, a: 1 }, weight: 1 }],
          effects: [{
            type: 'drop-shadow' as const,
            color: { r: 0, g: 0, b: 0, a: 0.2 },
            offset: { x: 0, y: 2 },
            blur: 8,
            spread: 0,
          }],
          cornerRadius: [4, 4, 4, 4] as [number, number, number, number],
          text: {
            characters: 'Hello',
            fontSize: 16,
            fontFamily: 'Inter',
            color: { r: 0, g: 0, b: 0, a: 1 },
            fontWeight: 600,
            fontStyle: 'normal' as const,
            lineHeight: { unit: 'px' as const, value: 20 },
            letterSpacing: { unit: 'px' as const, value: 0 },
            textAlign: 'left' as const,
            textCase: 'none' as const,
            textDecoration: 'none' as const,
          },
        },
        assets: [{ id: 'asset-1', dataUrl: 'data:image/png;base64,AAAA' }],
      },
    },
  }
}

function injectAtPath(
  input: unknown,
  path: readonly (string | number)[],
  key: string | number,
  value: unknown,
): unknown {
  const clone = structuredClone(input) as Record<string | number, unknown>
  let target = clone
  for (const segment of path) target = target[segment] as Record<string | number, unknown>
  target[key] = value
  return clone
}

function deepProgram(nodeCount: number) {
  return {
    schemaVersion: 1,
    rootId: 'node-0',
    nodes: Array.from({ length: nodeCount }, (_, index) => ({
      id: `node-${index}`,
      parentId: index === 0 ? null : `node-${index - 1}`,
      kind: 'frame' as const,
      name: `Node ${index}`,
      geometry: { x: 0, y: 0, width: 10, height: 10, rotation: 0 },
      fixedArtboard: index === 0,
      layout: { kind: 'freeform' as const },
    })),
  }
}

function nativeCapabilityProgram() {
  const geometry = { x: 0, y: 0, width: 100, height: 100, rotation: 0 }
  return {
    schemaVersion: 1,
    rootId: 'artboard',
    nodes: [
      {
        id: 'artboard', parentId: null, kind: 'frame' as const,
        name: 'Artboard', geometry, fixedArtboard: true,
        layout: { kind: 'grid' as const, columns: 2, rows: 2, columnGap: 8, rowGap: 8 },
        componentRef: 'component-card',
        variableRefs: [{ property: 'gap', variableRef: 'variable-space-2' }],
      },
      {
        id: 'rectangle', parentId: 'artboard', kind: 'rectangle' as const,
        name: 'Rectangle', geometry,
        fills: [
          { kind: 'solid' as const, color: { r: 1, g: 0, b: 0, a: 1 } },
          {
            kind: 'linear-gradient' as const,
            angle: 45,
            stops: [
              { position: 0, color: { r: 0, g: 0, b: 0, a: 1 } },
              { position: 1, color: { r: 1, g: 1, b: 1, a: 1 } },
            ],
          },
        ],
        strokes: [{ width: 1, alignment: 'inside' as const, paint: { kind: 'solid' as const, color: { r: 0, g: 0, b: 0, a: 1 } } }],
        radii: [4, 4, 4, 4] as [number, number, number, number],
        effects: [{ kind: 'drop-shadow' as const, offsetX: 0, offsetY: 2, blur: 8, spread: 0, color: { r: 0, g: 0, b: 0, a: 0.2 } }],
        materialRefs: ['paint-brand'],
      },
      {
        id: 'ellipse', parentId: 'artboard', kind: 'ellipse' as const,
        name: 'Ellipse', geometry,
      },
      {
        id: 'text', parentId: 'artboard', kind: 'text' as const,
        name: 'Text', geometry, characters: 'Hello',
        typography: {
          fontFamily: 'Inter', fontSize: 16, fontWeight: 600, lineHeight: 20,
          letterSpacing: 0, textAlign: 'left' as const, fontStyle: 'normal' as const,
        },
      },
      {
        id: 'image', parentId: 'artboard', kind: 'image-placeholder' as const,
        name: 'Image', geometry, materialRef: 'image-hero', fit: 'cover' as const,
      },
    ],
  }
}

function withDecisionRefs(
  result: ReturnType<typeof nativeCompleteResult>,
  evidenceIds: string[],
  materialRefs: string[],
) {
  return {
    ...result,
    decisionManifest: {
      schemaVersion: 1,
      entries: [{ candidateElementId: 'root', evidenceIds, materialRefs }],
    },
  }
}

function withNodeDecisionMaterialRefs(
  result: ReturnType<typeof nativeMaterialAuthorityResult>,
  candidateElementId: string,
  materialRefs: string[],
) {
  return {
    ...result,
    decisionManifest: {
      ...result.decisionManifest,
      entries: result.decisionManifest.entries.map((entry) => entry.candidateElementId === candidateElementId
        ? { ...entry, materialRefs }
        : entry),
    },
  }
}
