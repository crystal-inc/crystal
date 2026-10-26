import { solidFill, hexToRgba } from '@repo/paint';
import { afterEach, describe, expect, it } from 'vitest';
import { buildTextDocFragment, createNode } from '@repo/engine/nodes';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import { serializeNodeToSvg } from '@repo/engine/svg-export';
import type { LayoutResult } from '@repo/renderer/shapes/text/layout';
import { setActiveTextLayoutSource } from '@repo/renderer/render-core/readback/activeTextLayoutSource';
import { createTextGeometryProvider } from '@/features/editor/core/operations/textGeometryProvider';

function fixture() {
  const graph = createStandaloneSceneGraph();
  const node = createNode('text', {
    transform: { x: 0, y: 0, width: 200, height: 100, rotation: 0 },
    text: {
      autoResize: 'fixed',
      verticalAlign: 'top',
      textTruncation: 'none',
      maxLines: null,
      leadingTrim: 'none',
      hangingPunctuation: false,
      hangingList: false,
      doc: buildTextDocFragment([
        { runs: [{ text: 'AV To fi', marks: [] }] },
        { runs: [{ text: 'Привет', marks: [] }] },
      ]),
    },
  });
  graph.addNode(node);
  // Minimal decoded-v3 surface consumed by the SVG position adapter. Snapshot
  // baselines are node-local absolute values (the second is not block-local).
  const canonical = {
    lines: [
      {
        blockStart: 0,
        baseline: 16,
        blockSize: 20,
        paragraphIndent: 3,
        runs: [{ text: 'AV To fi', sourceText: 'AV To fi', inlineSize: 54 }],
      },
      {
        blockStart: 20,
        baseline: 36,
        blockSize: 20,
        paragraphIndent: 5,
        runs: [{ text: 'Привет', sourceText: 'Привет', inlineSize: 48 }],
      },
    ],
    truncated: false,
    writingMode: 'horizontal-tb',
    inlineSize: 59,
    blockSize: 40,
  } as unknown as LayoutResult;
  return { graph, nodeId: node.id, canonical };
}

afterEach(() => setActiveTextLayoutSource(null));

describe('createTextGeometryProvider canonical positions', () => {
  it('returns null rather than fabricating positions on a source miss', () => {
    const { graph, nodeId } = fixture();
    setActiveTextLayoutSource({ getLayoutSnapshot: () => null });
    expect(
      createTextGeometryProvider(graph).getPositionedText(nodeId),
    ).toBeNull();
  });

  it('uses snapshot origins and absolute baselines across vertical line boundaries', () => {
    const { graph, nodeId, canonical } = fixture();
    setActiveTextLayoutSource({ getLayoutSnapshot: () => canonical });

    const positioned =
      createTextGeometryProvider(graph).getPositionedText(nodeId);

    expect(positioned).not.toBeNull();
    expect(positioned).toHaveLength(2);
    expect(positioned![1]!.blockStart).toBe(canonical.lines[1]!.blockStart);
    expect(positioned![1]!.baseline).toBe(canonical.lines[1]!.baseline);
    expect(positioned![0]!.runs[0]!.text).toBe('AV To fi');
    expect(positioned![1]!.runs[0]!.text).toBe('Привет');
  });

  it('uses the synchronous current-payload snapshot when the retained native snapshot cache is cold', () => {
    const { graph, nodeId, canonical } = fixture();
    const node = graph.getNode(nodeId)!;
    let requested: unknown = null;
    setActiveTextLayoutSource({
      // The first native SVG/plugin export reaches this branch before the
      // asynchronous NativeReadCache refresh has completed.
      getLayoutSnapshot: () => null,
      getLayoutSnapshotForOccurrence: (request) => {
        requested = request;
        return { ...request, layout: canonical };
      },
    });

    const result = serializeNodeToSvg(graph, nodeId, {
      text: createTextGeometryProvider(graph),
    });

    expect(requested).toEqual({ key: nodeId, node });
    expect(result.ok).toBe(true);
    expect(result.report.outcomes).not.toContainEqual(
      expect.objectContaining({
        kind: 'omitted',
        reason: expect.objectContaining({ code: 'text-unpositioned' }),
      }),
    );
    expect(result.svg).toContain('<tspan');
  });

  it('fuses authored styles by PM ranges across wrapped line fragments and keeps canonical run offsets', () => {
    const { graph, nodeId } = fixture();
    const node = graph.getNode(nodeId)!;
    node.components.text!.doc = buildTextDocFragment([
      {
        runs: [
          {
            text: 'ABCD',
            marks: [
              { type: 'fontSize', attrs: { value: 24, tokenRef: null } },
              { type: 'fills', attrs: { value: [solidFill(hexToRgba('#ff0000'))], tokenRef: null } },
            ],
          },
          {
            text: 'EF',
            marks: [
              { type: 'fontSize', attrs: { value: 12, tokenRef: null } },
              { type: 'fills', attrs: { value: [solidFill(hexToRgba('#0000ff'))], tokenRef: null } },
            ],
          },
        ],
      },
    ]);
    const wrapped = {
      lines: [
        {
          blockStart: 30,
          baseline: 48,
          blockSize: 24,
          paragraphIndent: 20,
          pmStart: 1,
          pmEnd: 3,
          runs: [
            {
              sourceText: 'AB',
              text: 'AB',
              pmStart: 1,
              pmEnd: 3,
              inlineSize: 20,
              inlineOffset: 4,
            },
          ],
        },
        {
          blockStart: 54,
          baseline: 72,
          blockSize: 24,
          paragraphIndent: 28,
          pmStart: 3,
          pmEnd: 7,
          runs: [
            {
              sourceText: 'CD',
              text: 'CD',
              pmStart: 3,
              pmEnd: 5,
              inlineSize: 20,
              inlineOffset: 2,
            },
            {
              sourceText: 'EF',
              text: 'EF',
              pmStart: 5,
              pmEnd: 7,
              inlineSize: 12,
              inlineOffset: 31,
            },
          ],
        },
      ],
      truncated: false,
      writingMode: 'horizontal-tb',
      inlineSize: 71,
      blockSize: 78,
    } as unknown as LayoutResult;
    setActiveTextLayoutSource({ getLayoutSnapshot: () => wrapped });

    const positioned =
      createTextGeometryProvider(graph).getPositionedText(nodeId)!;
    expect(positioned).toHaveLength(2);
    expect(positioned[0]!.runs[0]).toMatchObject({
      text: 'AB',
      fontSize: 24,
      xOffset: 4,
    });
    expect(positioned[1]!.runs[0]).toMatchObject({
      text: 'CD',
      fontSize: 24,
      xOffset: 2,
    });
    expect(positioned[1]!.runs[1]).toMatchObject({
      text: 'EF',
      fontSize: 12,
      xOffset: 31,
    });
  });

  it('asks the canonical source for the exact materialized occurrence instead of borrowing the source-node layout', () => {
    const { graph, nodeId, canonical } = fixture();
    const source = graph.getNode(nodeId)!;
    const occurrence = {
      key: '["virtual","instance",7]',
      node: {
        ...source,
        components: {
          ...source.components,
          transform: {
            ...source.components.transform,
            width: 32,
          },
        },
      },
    };
    let requested: unknown = null;
    setActiveTextLayoutSource({
      getLayoutSnapshot: () => {
        throw new Error('must not borrow the source-node layout');
      },
      getLayoutSnapshotForOccurrence: (request) => {
        requested = request;
        return { ...request, layout: canonical };
      },
    });

    const positioned = createTextGeometryProvider(graph).getPositionedText(
      nodeId,
      occurrence,
    );

    expect(requested).toEqual(occurrence);
    expect(positioned?.[0]?.runs[0]?.text).toBe('AV To fi');
  });

  it('fails closed when an occurrence source answers for a different materialization', () => {
    const { graph, nodeId, canonical } = fixture();
    const occurrence = {
      key: '["virtual","instance",7]',
      node: graph.getNode(nodeId)!,
    };
    setActiveTextLayoutSource({
      getLayoutSnapshot: () => canonical,
      getLayoutSnapshotForOccurrence: () => ({
        key: '["virtual","other-instance",7]',
        node: occurrence.node,
        layout: canonical,
      }),
    });

    expect(
      createTextGeometryProvider(graph).getPositionedText(nodeId, occurrence),
    ).toBeNull();
  });

  it('emits the canonical painted text while matching styles by authored PM ranges', () => {
    const { graph, nodeId, canonical } = fixture();
    const painted = {
      ...canonical,
      lines: [
        {
          ...canonical.lines[0]!,
          pmStart: 1,
          pmEnd: 4,
          runs: [
            {
              ...canonical.lines[0]!.runs[0]!,
              pmStart: 1,
              pmEnd: 4,
              sourceText: 'aßb',
              text: 'ASSB',
            },
          ],
        },
      ],
    } as LayoutResult;
    setActiveTextLayoutSource({ getLayoutSnapshot: () => painted });

    const positioned =
      createTextGeometryProvider(graph).getPositionedText(nodeId)!;

    expect(positioned[0]!.runs[0]!.text).toBe('ASSB');
  });

  it('uses authored run Fill overrides before the node default', () => {
    const { graph, nodeId, canonical } = fixture();
    const node = graph.getNode(nodeId)!;
    node.components.fills = {
      fills: [
        {
          ...solidFill({ r: 1, g: 0, b: 0, a: 1 }),
          opacity: 0.5,
        },
      ],
    };
    node.components.text!.doc = buildTextDocFragment([
      {
        runs: [
          {
            text: 'AV To fi',
            marks: [
              { type: 'fills', attrs: { value: [solidFill(hexToRgba('#0000ff'))], tokenRef: null } },
            ],
          },
        ],
      },
      { runs: [{ text: 'Привет', marks: [] }] },
    ]);
    const positionedCanonical = {
      ...canonical,
      lines: canonical.lines.map((line, lineIndex) => ({
        ...line,
        runs: line.runs.map((run) => ({
          ...run,
          pmStart: lineIndex === 0 ? 1 : 10,
          pmEnd: lineIndex === 0 ? 9 : 16,
        })),
      })),
    } as LayoutResult;
    setActiveTextLayoutSource({
      getLayoutSnapshot: () => positionedCanonical,
    });

    const positioned = createTextGeometryProvider(graph).getPositionedText(
      nodeId,
    );

    expect(positioned?.[0]?.runs[0]?.fills).toMatchObject([solidFill(hexToRgba('#0000ff'))]);
  });
});
