import { fc, it as propertyIt } from '@fast-check/vitest';
import { CollaborationGestureSchema } from '@repo/api-contracts';
import { describe, expect, it } from 'vitest';
import {
  createNode,
  buildTextDocFragment,
  textFragmentToPmJson,
} from '@repo/engine/nodes';
import {
  encodeAuthoredPreview,
  encodeCombinedPreview,
  decodeRemotePreview,
  encodeDocumentPreview,
  selectPagePreview,
  isPreviewOverEntryLimit,
} from '@/features/editor/core/workspace/collaboration/previewCodec';
import { MAX_COLLABORATION_PREVIEW_ENTRIES } from '@repo/api-contracts';

describe('authored collaboration preview codec', () => {
  it('names only an over-the-limit preview as one it may leave unshared', () => {
    const preview = (count: number) => ({
      previewId: 'p',
      overrides: new Map(
        Array.from({ length: count }, (_, i) => [
          `n${i}`,
          { appearance: { opacity: 0.5 } },
        ]),
      ),
      ghosts: [],
      hiddenNodeIds: [],
      reparents: [],
      reorders: [],
    });
    let refused: unknown;
    try {
      encodeAuthoredPreview(
        preview(MAX_COLLABORATION_PREVIEW_ENTRIES + 1) as never,
        1,
      );
    } catch (error) {
      refused = error;
    }
    expect(isPreviewOverEntryLimit(refused)).toBe(true);
    expect(
      isPreviewOverEntryLimit(new Error('UNSERIALIZABLE_AUTHORED_PREVIEW')),
    ).toBe(false);
  });

  it('retains sparse property patches and validates their effective shape', () => {
    const node = createNode('rect');
    node.id = 'node';
    const wire = encodeAuthoredPreview(
      {
        previewId: 'p',
        overrides: new Map([['node', { appearance: { opacity: 0.25 } }]]),
        ghosts: [],
        hiddenNodeIds: [],
        reparents: [{ nodeId: 'node', parentId: null, index: 'a1' }],
        reorders: [],
      },
      1,
    );
    const decoded = decodeRemotePreview(wire, 'page', () => node).scenePreview;
    expect(decoded?.overrides.get('node')).toEqual({
      appearance: { opacity: 0.25 },
    });
    expect(decoded?.reparents[0]?.index).toBe('a1');
    expect(
      decodeRemotePreview(
        { ...wire, overrides: { node: { transform: 'invalid' } } },
        'page',
        () => node,
      ),
    ).toEqual({});
  });
  it('roundtrips authored rich text preview without mutating the canonical fragment', () => {
    const node = createNode('text');
    node.id = 'text';
    const preview = buildTextDocFragment([
      {
        runs: [
          {
            text: 'Preview',
            marks: [{ type: 'fontSize', attrs: { value: 32, tokenRef: null } }],
          },
        ],
      },
    ]);
    const before = textFragmentToPmJson(node.components.text!.doc);
    const wire = encodeAuthoredPreview(
      {
        previewId: 'text-style',
        overrides: new Map([['text', { text: { doc: preview } }]]),
        ghosts: [],
        hiddenNodeIds: [],
        reparents: [],
        reorders: [],
      },
      1,
    );
    const remote = decodeRemotePreview(
      wire,
      'page',
      () => node,
    ).scenePreview?.overrides.get('text')?.text?.doc;
    expect(remote).toBeDefined();
    expect(textFragmentToPmJson(remote!)).toEqual(
      textFragmentToPmJson(preview),
    );
    expect(textFragmentToPmJson(node.components.text!.doc)).toEqual(before);
  });
  it('decodes a moving duplicate ghost and its separate parent-local sibling patches together', () => {
    const ghost = createNode('rect');
    ghost.id = 'copy';
    const sibling = createNode('rect');
    sibling.id = 'sibling';
    const wire = encodeCombinedPreview(
      {
        previewId: 'drag',
        overrides: new Map([['sibling', { transform: { x: 55 } }]]),
        ghosts: [{ node: ghost, parentId: null }],
        hiddenNodeIds: ['source'],
        reparents: [],
        reorders: [],
      },
      {
        gestureId: 'drag',
        kind: 'drag',
        nodeIds: ['copy'],
        overrides: new Map([
          ['copy', { transform: { ...ghost.components.transform, x: 140 } }],
        ]),
      },
      1,
    );
    const decoded = decodeRemotePreview(wire, 'page', (_, id) =>
      id === 'sibling' ? sibling : undefined,
    );
    expect(decoded.gesture?.overrides.get('copy')?.transform?.x).toBe(140);
    expect(decoded.scenePreview?.ghosts[0]?.node.id).toBe('copy');
    expect(decoded.scenePreview?.overrides.get('sibling')).toEqual({
      transform: { x: 55 },
    });
    expect(decoded.scenePreview?.hiddenNodeIds).toEqual(['source']);
  });
  propertyIt.prop([
    fc.array(fc.integer({ min: 1, max: 10_000 }), {
      minLength: 1,
      maxLength: 16,
    }),
  ])(
    'roundtrips independent page bodies without crossing identical node IDs or mutating canonical nodes',
    (widths) => {
      const canonical = widths.map((_, index) => {
        const node = createNode('rect');
        node.id = 'same-node-id';
        node.components.transform.width = 77 + index;
        return node;
      });
      const wire = CollaborationGestureSchema.parse(
        encodeDocumentPreview(
          {
            previewId: 'global',
            pages: new Map(
              widths.map((width, index) => [
                `page-${index}`,
                {
                  overrides: new Map([
                    ['same-node-id', { transform: { width } }],
                  ]),
                  ghosts: [],
                  hiddenNodeIds: [],
                  reparents: [],
                  reorders: [],
                },
              ]),
            ),
          },
          3,
        ),
      );
      widths.forEach((width, index) => {
        const pageId = `page-${index}`;
        const selected = selectPagePreview(wire, 'author-page', pageId)!;
        const decoded = decodeRemotePreview(
          selected,
          pageId,
          (requestedPage) => canonical[Number(requestedPage.slice(5))],
        );
        expect(decoded.scenePreview?.overrides.get('same-node-id')).toEqual({
          transform: { width },
        });
        expect(canonical[index]!.components.transform.width).toBe(77 + index);
      });
      expect(
        selectPagePreview(wire, 'author-page', 'unaffected-page'),
      ).toBeUndefined();
    },
  );
});
