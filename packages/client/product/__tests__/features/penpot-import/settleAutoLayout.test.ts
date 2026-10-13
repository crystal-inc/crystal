import { describe, expect, it } from 'vitest';
import {
  createDefaultGeometryStages,
  type GeometryProjectionEnvironment,
} from '@repo/renderer/geometry-projection';
import { createNode, type BaseNode } from '@repo/engine/nodes';
import { SOURCE_IMPORT_LIMITS } from '@repo/engine/import';
import { normalizePenpotAutoLayout } from '@/features/penpot-import/normalizeAutoLayout';
import { settlePenpotAutoLayout } from '@/features/penpot-import/settleAutoLayout';

const environment: GeometryProjectionEnvironment = {
  createMeasureContext: () => ({
    font: '',
    measureText: (text: string) => ({ width: text.length * 10 }),
  }),
  resolveFontCoverageFallback: (runs) => [...runs],
  segmentGraphemes: (text: string) => Array.from(text, (_, index) => index),
  resolveAutoLayoutBaseline: () => undefined,
  compareCodeUnits: (left: string, right: string) =>
    left < right ? -1 : left > right ? 1 : 0,
  createStages: createDefaultGeometryStages,
};

function normalizedEmpty() {
  const container = createNode('frame');
  container.id = 'container';
  return normalizePenpotAutoLayout({
    kind: 'penpot-source',
    container,
    source: {
      bounds: { x: 0, y: 0, width: 100, height: 100 },
      direction: 'row',
      wrap: 'nowrap',
      justifyContent: 'start',
      alignItems: 'start',
      alignContent: 'start',
      horizontalSizing: 'fix',
      verticalSizing: 'fix',
      padding: { top: 0, right: 0, bottom: 0, left: 0 },
      gap: { row: 0, column: 0 },
    },
    order: [],
    children: [],
  });
}

function childManifest(nodes: readonly BaseNode[]) {
  return new Map(
    nodes.map((parent) => [
      parent.id,
      nodes
        .filter((node) => node.parentId === parent.id)
        .map((node) => node.id),
    ]),
  );
}

describe('settlePenpotAutoLayout', () => {
  it('rejects an oversized island before inspecting or cloning entries', () => {
    const normalized = normalizedEmpty();
    expect(normalized.status).toBe('normalized');
    if (normalized.status !== 'normalized') return;
    const nodes = Array.from(
      { length: SOURCE_IMPORT_LIMITS.maxNodesPerPage + 1 },
      () => normalized.container,
    );
    Object.defineProperty(nodes, '0', {
      get() {
        throw new Error('over-budget entries must not be inspected or cloned');
      },
    });
    expect(
      settlePenpotAutoLayout({
        normalized,
        pageId: 'page',
        nodes,
        rootIds: ['container'],
        childIdsByParent: new Map(),
        environment,
      }),
    ).toMatchObject({
      status: 'rejected',
      diagnostics: [expect.objectContaining({ code: 'resource-limit' })],
    });
  });

  it('rejects illegal parenting before projecting the transient scene', () => {
    const normalized = normalizedEmpty();
    expect(normalized.status).toBe('normalized');
    if (normalized.status !== 'normalized') return;
    const leafParent = createNode('rect');
    leafParent.id = 'leaf-parent';
    const illegalChild = createNode('rect');
    illegalChild.id = 'illegal-child';
    illegalChild.parentId = leafParent.id;
    const nodes = [normalized.container, leafParent, illegalChild];
    expect(
      settlePenpotAutoLayout({
        normalized,
        pageId: 'page',
        nodes,
        rootIds: [normalized.container.id, leafParent.id],
        childIdsByParent: childManifest(nodes),
        environment,
      }),
    ).toMatchObject({
      status: 'rejected',
      diagnostics: [
        expect.objectContaining({
          code: 'unsupported-value',
          field: 'nodes[illegal-child].parentId',
        }),
      ],
    });
  });

  it('rejects an incomplete child manifest instead of settling an open island', () => {
    const normalized = normalizedEmpty();
    expect(normalized.status).toBe('normalized');
    if (normalized.status !== 'normalized') return;
    expect(
      settlePenpotAutoLayout({
        normalized,
        pageId: 'page',
        nodes: [normalized.container],
        rootIds: [normalized.container.id],
        childIdsByParent: new Map(),
        environment,
      }),
    ).toMatchObject({
      status: 'rejected',
      diagnostics: [expect.objectContaining({ code: 'missing-dependency' })],
    });
  });
});
