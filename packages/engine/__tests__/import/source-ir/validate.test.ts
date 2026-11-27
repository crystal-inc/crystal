import { describe, it, expect } from 'vitest';
import { createNode } from '@repo/engine/nodes';
import type { BaseNode } from '@repo/engine/nodes';
import type { Fill } from '@repo/paint';
import {
  SOURCE_IMPORT_LIMITS,
  validateSourceIR,
  validateSourceIRSteps,
  type ImportWarning,
  type SourceImportIR,
  type SourceImportPage,
  type SourceIRProblem,
} from '@repo/engine/import';

// --- Fixture helpers --------------------------------------------------------

let idSeq = 0;
function nid(prefix = 'n'): string {
  idSeq += 1;
  return `${prefix}-${idSeq}`;
}

type NodeInit = NonNullable<Parameters<typeof createNode>[1]>;

/** A `BaseNode` with an explicit id + parent link (createNode randomizes id). */
function node(
  id: string,
  type: BaseNode['type'],
  parentId: string | null,
  init?: Omit<NodeInit, 'transform'> & { transform?: NodeInit['transform'] },
): BaseNode {
  return {
    ...createNode(type, {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
      ...init,
    }),
    id,
    parentId,
  };
}

function imageFill(hash: string): Fill {
  return {
    paint: { type: 'image', imageHash: hash, scaleMode: 'fill' },
    opacity: 1,
    visible: true,
  };
}

function page(
  partial: Partial<SourceImportPage> & { nodes: readonly BaseNode[] },
): SourceImportPage {
  return {
    meta: partial.meta ?? { name: 'Page' },
    nodes: partial.nodes,
    rootIds:
      partial.rootIds ??
      partial.nodes.filter((n) => n.parentId === null).map((n) => n.id),
    imageNodeAssets: partial.imageNodeAssets ?? new Map(),
  };
}

function ir(
  partial: Partial<SourceImportIR> & { pages: readonly SourceImportPage[] },
): SourceImportIR {
  return {
    pages: partial.pages,
    assets: partial.assets ?? new Map(),
    warnings: partial.warnings ?? [],
  };
}

function problemKinds(
  result: ReturnType<typeof validateSourceIR>,
): SourceIRProblem['kind'][] {
  return result.ok ? [] : result.problems.map((p) => p.kind);
}

// --- Tests ------------------------------------------------------------------

describe('validateSourceIR — valid graphs', () => {
  it('validates a 2-page tree with an image node referencing a staged asset', () => {
    const hash = 'sha256-abc';
    const bytes = new Uint8Array([1, 2, 3, 4]);

    // Page 1: frame → rect child (legal parenting, parents-first).
    const frameId = nid('frame');
    const rectId = nid('rect');
    const p1 = page({
      meta: { name: 'Cover' },
      nodes: [node(frameId, 'frame', null), node(rectId, 'rect', frameId)],
    });

    // Page 2: a single image node whose bytes are staged by content hash.
    const imgId = nid('img');
    const p2 = page({
      meta: { name: 'Assets' },
      nodes: [node(imgId, 'image', null)],
      imageNodeAssets: new Map([[imgId, hash]]),
    });

    const result = validateSourceIR(
      ir({ pages: [p1, p2], assets: new Map([[hash, bytes]]) }),
    );

    expect(result.ok).toBe(true);
  });

  it('validates an image FILL referencing a staged asset', () => {
    const hash = 'sha256-fill';
    const rectId = nid('rect');
    const p = page({
      nodes: [
        node(rectId, 'rect', null, { fills: { fills: [imageFill(hash)] } }),
      ],
    });
    const result = validateSourceIR(
      ir({ pages: [p], assets: new Map([[hash, new Uint8Array([9])]]) }),
    );
    expect(result.ok).toBe(true);
  });

  it('validates an empty IR (no pages)', () => {
    expect(validateSourceIR(ir({ pages: [] })).ok).toBe(true);
  });
});

describe('validateSourceIRSteps', () => {
  it('suspends between nodes and answers what validateSourceIR does', () => {
    const nodes: BaseNode[] = [node('root', 'frame', null)];
    for (let i = 0; i < 300; i++) nodes.push(node(`c-${i}`, 'rect', 'root'));
    // A defect late in the page is still found by the stepped run.
    nodes.push(node('lost', 'rect', 'nowhere'));
    const input = ir({ pages: [page({ nodes, rootIds: ['root'] })] });
    const steps = validateSourceIRSteps(input);
    let suspended = 0;
    let next = steps.next();
    while (!next.done) {
      suspended += 1;
      next = steps.next();
    }
    expect(suspended).toBeGreaterThan(3);
    expect(next.value).toEqual(validateSourceIR(input));
    expect(next.value.ok).toBe(false);
  });
});

describe('validateSourceIR — structural problems', () => {
  it('reports parents-out-of-order when a child precedes its in-page parent', () => {
    const frameId = nid('frame');
    const rectId = nid('rect');
    // Child listed BEFORE its parent — violates the parents-first invariant.
    const p = page({
      nodes: [node(rectId, 'rect', frameId), node(frameId, 'frame', null)],
      rootIds: [frameId],
    });
    const result = validateSourceIR(ir({ pages: [p] }));

    expect(result.ok).toBe(false);
    expect(problemKinds(result)).toContain('parents-out-of-order');
    if (!result.ok) {
      const problem = result.problems.find(
        (p) => p.kind === 'parents-out-of-order',
      );
      expect(problem).toMatchObject({
        pageIndex: 0,
        nodeId: rectId,
        parentId: frameId,
      });
    }
  });

  it('reports a duplicate node id within a page', () => {
    const dup = nid('dup');
    const p = page({
      nodes: [node(dup, 'rect', null), node(dup, 'ellipse', null)],
    });
    expect(problemKinds(validateSourceIR(ir({ pages: [p] })))).toContain(
      'duplicate-node-id',
    );
  });

  it('reports an unknown parent reference', () => {
    const rectId = nid('rect');
    const p = page({
      nodes: [node(rectId, 'rect', 'ghost-parent')],
      rootIds: [],
    });
    const kinds = problemKinds(validateSourceIR(ir({ pages: [p] })));
    expect(kinds).toContain('unknown-parent');
  });

  it('reports a rootId that is not present in the page', () => {
    const rectId = nid('rect');
    const p = page({
      nodes: [node(rectId, 'rect', null)],
      rootIds: [rectId, 'phantom'],
    });
    expect(problemKinds(validateSourceIR(ir({ pages: [p] })))).toContain(
      'dangling-root',
    );
  });
});

describe('validateSourceIR — asset problems', () => {
  it('returns a typed invalid-node problem for malformed paint collections', () => {
    const malformed = node(nid('malformed'), 'rect', null);
    (
      malformed.components as unknown as {
        fills: { fills: object };
      }
    ).fills = { fills: {} };

    const result = validateSourceIR(
      ir({ pages: [page({ nodes: [malformed] })] }),
    );
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.problems).toEqual([
        expect.objectContaining({
          kind: 'invalid-node',
          nodeId: malformed.id,
          reason: 'fills.fills must be an array',
        }),
      ]);
    }
  });

  it('rejects a negative imported min/max bound', () => {
    const invalid = node(nid('negative-min'), 'rect', null, {
      layoutChild: {
        sizing: { horizontal: 'fixed', vertical: 'fixed' },
        participation: 'flow',
        bounds: { horizontal: { min: -1 }, vertical: {} },
      },
    });

    const result = validateSourceIR(
      ir({ pages: [page({ nodes: [invalid] })] }),
    );
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.problems).toEqual([
        expect.objectContaining({
          kind: 'invalid-node',
          nodeId: invalid.id,
          reason: 'layoutChild.bounds.horizontal.min must be non-negative',
        }),
      ]);
    }
  });

  it('reports a missing asset for an image NODE hash', () => {
    const imgId = nid('img');
    const p = page({
      nodes: [node(imgId, 'image', null)],
      imageNodeAssets: new Map([[imgId, 'sha256-missing']]),
    });
    const result = validateSourceIR(ir({ pages: [p], assets: new Map() }));

    expect(result.ok).toBe(false);
    if (!result.ok) {
      const problem = result.problems.find((p) => p.kind === 'missing-asset');
      expect(problem).toMatchObject({
        nodeId: imgId,
        hash: 'sha256-missing',
        via: 'image-node',
      });
    }
  });

  it('reports a missing asset for an image FILL hash', () => {
    const rectId = nid('rect');
    const p = page({
      nodes: [
        node(rectId, 'rect', null, {
          fills: { fills: [imageFill('sha256-nope')] },
        }),
      ],
    });
    const result = validateSourceIR(ir({ pages: [p], assets: new Map() }));
    if (!result.ok) {
      const problem = result.problems.find((p) => p.kind === 'missing-asset');
      expect(problem).toMatchObject({
        nodeId: rectId,
        hash: 'sha256-nope',
        via: 'fill',
      });
    } else {
      expect.fail('expected a missing-asset problem');
    }
  });
});

describe('validateSourceIR — parenting legality', () => {
  it('reports an illegal parenting edge (section under a frame)', () => {
    // A section may only live under another section or the root
    // (allowedParentTypes: ['section']). Nesting it under a frame is illegal.
    const frameId = nid('frame');
    const sectionId = nid('section');
    const p = page({
      nodes: [
        node(frameId, 'frame', null),
        node(sectionId, 'section', frameId),
      ],
      rootIds: [frameId],
    });
    const result = validateSourceIR(ir({ pages: [p] }));

    expect(result.ok).toBe(false);
    if (!result.ok) {
      const problem = result.problems.find(
        (p) => p.kind === 'illegal-parenting',
      );
      expect(problem).toMatchObject({
        pageIndex: 0,
        parentId: frameId,
        childId: sectionId,
      });
    }
  });
});

describe('validateSourceIR — resource limits', () => {
  it('accepts a page whose layers all sit at the top level', () => {
    const nodes = Array.from(
      { length: SOURCE_IMPORT_LIMITS.maxNodesPerPage },
      (_, index) => node(`top-${index}`, 'rect', null),
    );

    expect(validateSourceIR(ir({ pages: [page({ nodes })] }))).toEqual({
      ok: true,
    });
  });

  it('continues collecting the full problem list after a page exceeds its node budget', () => {
    const nodes = Array.from(
      { length: SOURCE_IMPORT_LIMITS.maxNodesPerPage + 1 },
      (_, index) => node(`oversized-${index}`, 'rect', null),
    );
    const result = validateSourceIR(
      ir({
        pages: [
          page({
            nodes,
            imageNodeAssets: new Map([['oversized-0', 'sha256-missing']]),
          }),
        ],
      }),
    );

    expect(problemKinds(result)).toEqual(
      expect.arrayContaining(['resource-limit', 'missing-asset']),
    );
    if (!result.ok) {
      expect(
        result.problems.filter((problem) => problem.kind === 'resource-limit'),
      ).toEqual([
        {
          kind: 'resource-limit',
          pageIndex: 0,
          resource: 'nodes',
          actual: SOURCE_IMPORT_LIMITS.maxNodesPerPage + 1,
          limit: SOURCE_IMPORT_LIMITS.maxNodesPerPage,
        },
      ]);
    }
  });
});

describe('validateSourceIR — malformed containers', () => {
  it('returns a typed problem instead of throwing for a malformed page map', () => {
    const malformed = {
      pages: [
        {
          meta: { name: 'Malformed' },
          nodes: [],
          rootIds: [],
          imageNodeAssets: {},
        },
      ],
      assets: new Map(),
      warnings: [],
    } as unknown as SourceImportIR;

    expect(validateSourceIR(malformed)).toEqual({
      ok: false,
      problems: [
        {
          kind: 'malformed-source-ir',
          path: 'pages[0].imageNodeAssets',
          reason: 'must be a Map',
        },
      ],
    });
  });
});

describe('ImportWarning shape', () => {
  it('round-trips the unified warning shape through the IR', () => {
    const warnings: readonly ImportWarning[] = [
      { feature: 'Layer type', reason: 'Unsupported mask dropped' },
      { nodeId: 'n-42', feature: 'Effect', reason: 'Backdrop blur flattened' },
    ];
    const built = ir({ pages: [], warnings });
    expect(built.warnings).toEqual(warnings);
    const [skipped, attached] = built.warnings;
    // Optional nodeId is genuinely optional (absent on a fully-skipped node).
    expect(skipped && 'nodeId' in skipped).toBe(false);
    expect(attached?.nodeId).toBe('n-42');
  });
});

it.each([
  {
    id: '',
    family: 'Source',
    weight: 400,
    italic: false,
    bytes: new Uint8Array([1]),
  },
  {
    id: 'font',
    family: '',
    weight: 400,
    italic: false,
    bytes: new Uint8Array([1]),
  },
  {
    id: 'font',
    family: 'Source',
    weight: Infinity,
    italic: false,
    bytes: new Uint8Array([1]),
  },
  {
    id: 'font',
    family: 'Source',
    weight: 400,
    italic: false,
    bytes: new Uint8Array(),
  },
  {
    id: 'font',
    family: 'Source',
    weight: 400,
    italic: false,
    bytes: new Uint8Array(5_000_001),
  },
])('rejects invalid exact font resources before import mutation', (font) => {
  const result = validateSourceIR({
    pages: [],
    assets: new Map(),
    warnings: [],
    fonts: [font],
  });
  expect(result.ok).toBe(false);
  if (!result.ok) expect(result.problems[0]!.kind).toBe('malformed-source-ir');
});

it('rejects ambiguous duplicated exact font resource identities', () => {
  const font = {
    id: 'font',
    family: 'Source',
    weight: 400,
    italic: false,
    bytes: new Uint8Array([1]),
  };
  const result = validateSourceIR({
    pages: [],
    assets: new Map(),
    warnings: [],
    fonts: [font, font],
  });
  expect(result.ok).toBe(false);
});
