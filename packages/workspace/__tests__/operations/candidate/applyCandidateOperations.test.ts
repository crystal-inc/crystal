import { textFragmentToPmJson } from '@repo/engine/nodes';
import {
  createNativeSceneResourceBundle,
  encodeNativeSceneSnapshot,
} from '@repo/engine/serialization';
import { createTestNode as createNode } from '@repo/engine/testing';
import * as Y from 'yjs';
import { describe, expect, it } from 'vitest';
import { WorkspaceTesting } from '../../../src/testing';
import {
  applyCandidateOperations,
  createCandidateImmutableResourceContext,
} from '../../../src/operations/candidate/applyCandidateOperations';
import {
  candidateNode,
  tokenSetFromPaths,
  EMPTY_CONTEXT,
  EMPTY_RESOURCE_BUNDLE,
} from './_fixtures';

describe('applyCandidateOperations', () => {
  it('rejects a target that changes after dry-run instead of committing a stale plan', async () => {
    const workspace = await WorkspaceTesting.open({
      workspaceId: 'candidate-stale-plan',
    });
    const page = workspace.getPages()[0]!;

    const result = await applyCandidateOperations(
      {
        workspace,
        page,
        resources: EMPTY_CONTEXT,
        operations: [
          { kind: 'insertNode', node: candidateNode('must-not-land') },
        ],
      },
      {
        beforeTargetCommit: () => workspace.removePage(page.id),
      },
    );

    expect(result).toMatchObject({
      ok: false,
      diagnostics: [{ code: 'invalid-operation', operationIndex: null }],
    });
    expect(workspace.getPage(page.id)).toBeUndefined();
    expect(page.sceneGraph.getNode('must-not-land')).toBeUndefined();
    await workspace.destroy();
  });

  it('rejects a page owned by another workspace without mutating either document', async () => {
    const workspace = await WorkspaceTesting.open({
      workspaceId: 'candidate-owner-a',
    });
    const foreignWorkspace = await WorkspaceTesting.open({
      workspaceId: 'candidate-owner-b',
    });
    const foreignPage = foreignWorkspace.getPages()[0]!;
    const beforeWorkspace = Y.encodeStateAsUpdate(workspace.ydoc);
    const beforeForeign = Y.encodeStateAsUpdate(foreignWorkspace.ydoc);
    const beforeWorkspaceUndo = workspace.undo.undoStackLength;
    const beforeForeignUndo = foreignWorkspace.undo.undoStackLength;

    const result = await applyCandidateOperations({
      workspace,
      page: foreignPage,
      resources: EMPTY_CONTEXT,
      operations: [
        { kind: 'insertNode', node: candidateNode('must-not-land') },
      ],
    });

    expect(result).toMatchObject({
      ok: false,
      diagnostics: [{ code: 'invalid-operation', operationIndex: null }],
    });
    expect(Y.encodeStateAsUpdate(workspace.ydoc)).toEqual(beforeWorkspace);
    expect(Y.encodeStateAsUpdate(foreignWorkspace.ydoc)).toEqual(beforeForeign);
    expect(workspace.undo.undoStackLength).toBe(beforeWorkspaceUndo);
    expect(foreignWorkspace.undo.undoStackLength).toBe(beforeForeignUndo);

    await workspace.destroy();
    await foreignWorkspace.destroy();
  });

  it('validates then applies one parent-first batch in one atomic boundary', async () => {
    const workspace = await WorkspaceTesting.open({
      workspaceId: 'candidate-basic',
    });
    const page = workspace.getPages()[0]!;
    const beforeUndo = workspace.undo.undoStackLength;

    const result = await applyCandidateOperations({
      workspace,
      page,
      resources: EMPTY_CONTEXT,
      operations: [
        { kind: 'insertNode', node: candidateNode('root', 'frame') },
        { kind: 'insertNode', node: candidateNode('child', 'text', 'root') },
        {
          kind: 'updateComponent',
          nodeId: 'child',
          patch: {
            component: 'text',
            value: {
              autoResize: 'auto-height',
              verticalAlign: 'top',
              textTruncation: 'none',
              maxLines: null,
              leadingTrim: 'none',
              hangingPunctuation: false,
              hangingList: false,
            },
          },
        },
        {
          kind: 'setTextContent',
          nodeId: 'child',
          document: { paragraphs: [{ id: 'p-1', text: 'Hello' }] },
        },
        {
          kind: 'applyTextMark',
          nodeId: 'child',
          range: { paragraphId: 'p-1', from: 0, to: 5 },
          mark: { type: 'fontWeight', value: 700, tokenRef: null },
        },
        {
          kind: 'applyParagraphAttr',
          nodeId: 'child',
          paragraphId: 'p-1',
          attr: { type: 'textAlign', value: 'center' },
        },
      ],
    });

    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error(result.diagnostics[0]?.message);
    expect(result.rootIds).toEqual(['root']);
    expect(result.operationNativeIds).toEqual([
      ['root'],
      ['child'],
      ['child'],
      ['child'],
      ['child'],
      ['child'],
    ]);
    expect(result.candidateToNativeId).toEqual({
      root: 'root',
      child: 'child',
    });
    expect(page.sceneGraph.getChildIds('root')).toEqual(['child']);
    const text = page.sceneGraph.getNode('child')!.components.text!;
    expect(textFragmentToPmJson(text.doc)).toMatchObject({
      type: 'doc',
      content: [
        {
          type: 'paragraph',
          attrs: { textAlign: 'center' },
          content: [
            { type: 'text', text: 'Hello', marks: [{ type: 'fontWeight' }] },
          ],
        },
      ],
    });
    expect(workspace.undo.undoStackLength).toBe(beforeUndo + 1);
    expect(workspace.undo.peekUndoLabel()).toBe('Apply candidate');
    await workspace.destroy();
  });

  it('preserves fractional transforms emitted by the canonical Flex solver', async () => {
    const workspace = await WorkspaceTesting.open({
      workspaceId: 'candidate-fractional-flex-transform',
    });
    const page = workspace.getPages()[0]!;
    const transform = {
      x: 10.25,
      y: -4.75,
      width: 99.5,
      height: 40.125,
      rotation: 0,
    };

    const result = await applyCandidateOperations({
      workspace,
      page,
      resources: EMPTY_CONTEXT,
      operations: [
        { kind: 'insertNode', node: candidateNode('flex-child', 'rect') },
        {
          kind: 'updateComponent',
          nodeId: 'flex-child',
          patch: {
            component: 'transform',
            value: transform,
            preserveFractionalTransform: true,
          },
        },
      ],
    });

    expect(result.ok).toBe(true);
    expect(page.sceneGraph.getNode('flex-child')?.components.transform).toEqual(
      transform,
    );
    await workspace.destroy();
  });

  it('supports collections, tokens, bindings, modes, and immutable component refs', async () => {
    const workspace = await WorkspaceTesting.open({
      workspaceId: 'candidate-rich',
    });
    const page = workspace.getPages()[0]!;
    const set = createNode('frame');
    set.id = 'frozen-set';
    set.components.componentSet = {
      defaultVariantId: 'frozen-variant',
      variantAxes: [],
    };
    const variant = createNode('frame');
    variant.id = 'frozen-variant';
    variant.parentId = set.id;
    variant.components.componentVariant = { coordinates: {} };
    page.sceneGraph.addNode(set);
    page.sceneGraph.addNode(variant, set.id);

    const resources = createCandidateImmutableResourceContext({
      snapshot: encodeNativeSceneSnapshot(page.sceneGraph, ['frozen-set']),
      resources: EMPTY_RESOURCE_BUNDLE,
    });
    const result = await applyCandidateOperations({
      workspace,
      page,
      resources,
      operations: [
        { kind: 'insertNode', node: candidateNode('rect-1') },
        {
          kind: 'insertCollectionItem',
          nodeId: 'rect-1',
          item: {
            id: 'fill-1',
            collection: 'fills',
            value: {
              referenceId: 'fill-1',
              paint: { type: 'solid', color: { r: 1, g: 0, b: 0, a: 1 } },
              opacity: 1,
              visible: true,
            },
          },
        },
        {
          kind: 'createTokenSet',
          set: { id: 'candidate-set', name: 'candidate' },
        },
        {
          kind: 'setToken',
          token: {
            setId: 'candidate-set',
            path: 'brand',
            definition: {
              name: 'brand',
              type: 'color',
              value: { type: 'color', source: '#ff0000' },
            },
          },
        },
        {
          kind: 'applyToken',
          nodeId: 'rect-1',
          binding: {
            setId: 'candidate-set',
            path: 'brand',
            target: { kind: 'fill', fillKey: 'fill-1', field: 'paint' },
          },
        },
        {
          kind: 'createThemeGroup',
          themeGroup: { id: 'candidate-collection', name: 'Theme' },
        },
        {
          kind: 'addTheme',
          themeGroupId: 'candidate-collection',
          theme: {
            id: 'candidate-mode',
            name: 'Default',
            groupId: 'theme',
            sets: [{ setId: 'candidate-set', status: 'enabled' }],
          },
        },
        {
          kind: 'setActiveTheme',
          themeGroupId: 'candidate-collection',
          themeId: 'candidate-mode',
        },
        {
          kind: 'createInstance',
          nodeId: 'instance-1',
          componentId: 'frozen-set',
        },
      ],
    });

    if (!result.ok) throw new Error(result.diagnostics[0]?.message);
    expect(result.ok).toBe(true);
    expect(
      page.sceneGraph.getNode('rect-1')?.components.valueSources?.sources,
    ).toMatchObject({
      'fill:fill-1:paint': { source: '{brand}' },
    });
    expect(
      workspace.tokenStore.getTokenAtPath('candidate-set', 'brand'),
    ).toMatchObject({ kind: 'Found' });
    expect(
      workspace.tokenStore.getTokenThemeGroup('candidate-collection')
        ?.themeIds,
    ).toEqual(['candidate-mode']);
    expect(
      workspace.tokenStore
        .getActiveTokenThemes()
        .get('candidate-collection'),
    ).toBe('candidate-mode');
    expect(page.sceneGraph.getNode('instance-1')?.components.instance).toEqual({
      componentSetId: 'frozen-set',
      variantId: 'frozen-variant',
    });
    await workspace.destroy();
  });

  it('rejects candidate numeric bindings that violate the canonical Property contract', async () => {
    const workspace = await WorkspaceTesting.open({
      workspaceId: 'candidate-canonical-property-contract',
    });
    const page = workspace.getPages()[0]!;
    const before = Y.encodeStateAsUpdate(workspace.ydoc);

    const result = await applyCandidateOperations({
      workspace,
      page,
      resources: EMPTY_CONTEXT,
      operations: [
        { kind: 'insertNode', node: candidateNode('percentage-width') },
        {
          kind: 'createTokenSet',
          set: { id: 'dimension-set', name: 'dimensions' },
        },
        {
          kind: 'setToken',
          token: {
            setId: 'dimension-set',
            path: 'layout.percentage-width',
            definition: {
              name: 'percentage width',
              type: 'dimension',
              value: { type: 'dimension', source: '50%' },
            },
          },
        },
        {
          kind: 'applyToken',
          nodeId: 'percentage-width',
          binding: {
            setId: 'dimension-set',
            path: 'layout.percentage-width',
            target: { kind: 'transform', field: 'width' },
          },
        },
      ],
    });

    expect(result).toMatchObject({
      ok: false,
      diagnostics: [{ code: 'invalid-operation', operationIndex: 3 }],
    });
    expect(Y.encodeStateAsUpdate(workspace.ydoc)).toEqual(before);
    await workspace.destroy();
  });

  it('rejects candidate Property bindings from a Reference-only Set', async () => {
    const workspace = await WorkspaceTesting.open({
      workspaceId: 'candidate-reference-only-property-source',
    });
    const page = workspace.getPages()[0]!;
    const frozenSet = tokenSetFromPaths('frozen-dimensions', 'dimensions', {
      'layout.width': {
        name: 'layout.width',
        type: 'dimension',
        value: { type: 'dimension', source: '120px' },
      },
    });
    workspace.tokenStore.addSet(frozenSet);
    workspace.tokenStore.setTokenSetStatus(
      'frozen-dimensions',
      'reference-only',
    );
    const resources = createCandidateImmutableResourceContext({
      snapshot: { schemaVersion: 4, nodes: [], rootIds: [] },
      resources: createNativeSceneResourceBundle({
        schemaVersion: 2,
        fonts: [],
        images: [],
        tokenSets: [
          {
            id: 'frozen-dimensions',
            name: 'dimensions',
            tokens: {
              'layout.width': {
                name: 'layout.width',
                type: 'dimension',
                value: { type: 'dimension', source: '120px' },
              },
            },
          },
        ],
        tokenSetStatuses: { 'frozen-dimensions': 'reference-only' },
        themes: [],
        themeGroups: [],
        activeThemes: [],
      }),
    });
    const before = Y.encodeStateAsUpdate(workspace.ydoc);

    const result = await applyCandidateOperations({
      workspace,
      page,
      resources,
      operations: [
        { kind: 'insertNode', node: candidateNode('reference-only-width') },
        {
          kind: 'applyToken',
          nodeId: 'reference-only-width',
          binding: {
            setId: 'frozen-dimensions',
            path: 'layout.width',
            target: { kind: 'transform', field: 'width' },
          },
        },
      ],
    });

    expect(result).toMatchObject({
      ok: false,
      diagnostics: [{ code: 'invalid-operation', operationIndex: 1 }],
    });
    expect(Y.encodeStateAsUpdate(workspace.ydoc)).toEqual(before);
    await workspace.destroy();
  });

  it.each([
    ['order', (workspace: Awaited<ReturnType<typeof WorkspaceTesting.open>>) => {
      workspace.tokenStore.reorderSets(['b', 'a']);
    }],
    ['status', (workspace: Awaited<ReturnType<typeof WorkspaceTesting.open>>) => {
      workspace.tokenStore.setTokenSetStatus('a', 'disabled');
    }],
  ] as const)(
    'rejects live Token Set %s drift from immutable candidate resources before writing',
    async (_field, mutateLiveStore) => {
      const workspace = await WorkspaceTesting.open({
        workspaceId: `candidate-frozen-token-set-${_field}`,
      });
      const page = workspace.getPages()[0]!;
      workspace.tokenStore.addSet({ id: 'a', name: 'A', tokens: {} });
      workspace.tokenStore.addSet({ id: 'b', name: 'B', tokens: {} });
      const resources = createCandidateImmutableResourceContext({
        snapshot: { schemaVersion: 4, nodes: [], rootIds: [] },
        resources: createNativeSceneResourceBundle({
          schemaVersion: 2,
          fonts: [],
          images: [],
          tokenSets: [
            { id: 'a', name: 'A', tokens: {} },
            { id: 'b', name: 'B', tokens: {} },
          ],
          tokenSetOrder: ['a', 'b'],
          tokenSetStatuses: { a: 'enabled', b: 'enabled' },
          themes: [],
          themeGroups: [],
          activeThemes: [],
        }),
      });
      let afterDrift: Uint8Array | undefined;
      let afterDriftUndo: number | undefined;

      const result = await applyCandidateOperations(
        {
          workspace,
          page,
          resources,
          operations: [{ kind: 'insertNode', node: candidateNode('must-not-land') }],
        },
        {
          beforeTargetCommit: () => {
            mutateLiveStore(workspace);
            afterDrift = Y.encodeStateAsUpdate(workspace.ydoc);
            afterDriftUndo = workspace.undo.undoStackLength;
          },
        },
      );

      expect(result).toMatchObject({
        ok: false,
        diagnostics: [{ code: 'frozen-definition', operationIndex: null }],
      });
      expect(afterDrift).toBeDefined();
      expect(Y.encodeStateAsUpdate(workspace.ydoc)).toEqual(afterDrift);
      expect(workspace.undo.undoStackLength).toBe(afterDriftUndo);
      expect(page.sceneGraph.getNode('must-not-land')).toBeUndefined();
      await workspace.destroy();
    },
  );

  it('rejects forward/cyclic refs and attempts to mutate frozen definitions before writing', async () => {
    const workspace = await WorkspaceTesting.open({
      workspaceId: 'candidate-reject',
    });
    const page = workspace.getPages()[0]!;
    const frozen = createNode('rect');
    frozen.id = 'frozen-node';
    page.sceneGraph.addNode(frozen);
    const before = Y.encodeStateAsUpdate(workspace.ydoc);

    const forward = await applyCandidateOperations({
      workspace,
      page,
      resources: createCandidateImmutableResourceContext({
        snapshot: encodeNativeSceneSnapshot(page.sceneGraph, ['frozen-node']),
        resources: EMPTY_RESOURCE_BUNDLE,
      }),
      operations: [
        {
          kind: 'insertNode',
          node: candidateNode('child', 'rect', 'future-parent'),
        },
        { kind: 'insertNode', node: candidateNode('future-parent', 'frame') },
      ],
    });
    expect(forward.ok).toBe(false);

    const frozenMutation = await applyCandidateOperations({
      workspace,
      page,
      resources: createCandidateImmutableResourceContext({
        snapshot: encodeNativeSceneSnapshot(page.sceneGraph, ['frozen-node']),
        resources: EMPTY_RESOURCE_BUNDLE,
      }),
      operations: [
        {
          kind: 'updateComponent',
          nodeId: 'frozen-node',
          patch: {
            component: 'transform',
            value: { x: 0, y: 0, width: 1, height: 1, rotation: 0 },
          },
        },
      ],
    });
    expect(frozenMutation.ok).toBe(false);

    const cyclicToken = await applyCandidateOperations({
      workspace,
      page,
      resources: EMPTY_CONTEXT,
      operations: [
        {
          kind: 'createTokenSet',
          set: { id: 'candidate-set', name: 'candidate' },
        },
        {
          kind: 'setToken',
          token: {
            setId: 'candidate-set',
            path: 'self',
            definition: {
              name: 'self',
              type: 'color',
              value: { type: 'color', source: '{self}' },
            },
          },
        },
      ],
    });
    expect(cyclicToken.ok).toBe(false);

    const incompatibleBinding = await applyCandidateOperations({
      workspace,
      page,
      resources: EMPTY_CONTEXT,
      operations: [
        { kind: 'insertNode', node: candidateNode('candidate-rect') },
        {
          kind: 'insertCollectionItem',
          nodeId: 'candidate-rect',
          item: {
            id: 'candidate-fill',
            collection: 'fills',
            value: {
              referenceId: 'candidate-fill',
              paint: { type: 'solid', color: { r: 1, g: 0, b: 0, a: 1 } },
              opacity: 1,
              visible: true,
            },
          },
        },
        {
          kind: 'createTokenSet',
          set: { id: 'number-set', name: 'numbers' },
        },
        {
          kind: 'setToken',
          token: {
            setId: 'number-set',
            path: 'amount',
            definition: {
              name: 'amount',
              type: 'number',
              value: { type: 'number', source: '1' },
            },
          },
        },
        {
          kind: 'applyToken',
          nodeId: 'candidate-rect',
          binding: {
            setId: 'number-set',
            path: 'amount',
            target: { kind: 'fill', fillKey: 'candidate-fill', field: 'paint' },
          },
        },
      ],
    });
    expect(incompatibleBinding).toMatchObject({
      ok: false,
      diagnostics: [{ code: 'incompatible-target', operationIndex: 4 }],
    });

    const outOfRangeBinding = await applyCandidateOperations({
      workspace,
      page,
      resources: EMPTY_CONTEXT,
      operations: [
        { kind: 'insertNode', node: candidateNode('opacity-rect') },
        {
          kind: 'createTokenSet',
          set: { id: 'opacity-set', name: 'opacity' },
        },
        {
          kind: 'setToken',
          token: {
            setId: 'opacity-set',
            path: 'opacity.invalid',
            definition: {
              name: 'invalid',
              type: 'opacity',
              value: { type: 'opacity', source: '2' },
            },
          },
        },
        {
          kind: 'applyToken',
          nodeId: 'opacity-rect',
          binding: {
            setId: 'opacity-set',
            path: 'opacity.invalid',
            target: { kind: 'appearance', field: 'opacity' },
          },
        },
      ],
    });
    expect(outOfRangeBinding).toMatchObject({
      ok: false,
      diagnostics: [{ code: 'invalid-operation', operationIndex: 3 }],
    });
    expect(Y.encodeStateAsUpdate(workspace.ydoc)).toEqual(before);
    await workspace.destroy();
  });

  it('authorizes every external font, image, and token mark through the frozen context', async () => {
    const workspace = await WorkspaceTesting.open({
      workspaceId: 'candidate-resource-authority',
    });
    const page = workspace.getPages()[0]!;
    const resourceBundle = createNativeSceneResourceBundle({
      schemaVersion: 2,
      fonts: [
        {
          id: 'font-inter',
          family: 'Inter',
          weight: 400,
          style: 'normal',
          bytes: [1, 2, 3],
        },
      ],
      images: [
        {
          id: 'a'.repeat(40),
          mimeType: 'image/png',
          width: 1,
          height: 1,
          bytes: [137, 80, 78, 71],
        },
      ],
      tokenSets: [
        {
          id: 'frozen-vars',
          name: 'frozen',
          tokens: {
            'type.family': {
              name: 'type.family',
              type: 'fontFamily',
              value: { type: 'fontFamily', source: 'Inter' },
            },
          },
        },
      ],
      themes: [],
      themeGroups: [],
      activeThemes: [],
    });
    workspace.addFont({
      id: 'font-inter',
      family: 'Inter',
      weight: 400,
      italic: false,
      bytes: new Uint8Array([1, 2, 3]),
    });
    workspace.addImage('a'.repeat(40), new Uint8Array([137, 80, 78, 71]));
    workspace.tokenStore.addSet(
      tokenSetFromPaths('frozen-vars', 'frozen', {
        'type.family': {
          name: 'type.family',
          type: 'fontFamily',
          value: { type: 'fontFamily', source: 'Inter' },
        },
      }),
    );
    const resources = createCandidateImmutableResourceContext({
      snapshot: { schemaVersion: 4, nodes: [], rootIds: [] },
      resources: resourceBundle,
    });

    expect(Object.isFrozen(resources)).toBe(true);
    expect(Object.isFrozen(resources.resources.fonts[0])).toBe(true);
    const result = await applyCandidateOperations({
      workspace,
      page,
      resources,
      operations: [
        {
          kind: 'insertNode',
          node: {
            ...candidateNode('image-node', 'image'),
            components: {
              ...candidateNode('image-node', 'image').components,
              image: { src: 'a'.repeat(40), fit: 'fill' },
              fills: {
                fills: [
                  {
                    referenceId: 'image-fill',
                    opacity: 1,
                    visible: true,
                    paint: {
                      type: 'image',
                      imageHash: 'a'.repeat(40),
                      scaleMode: 'fill',
                    },
                  },
                ],
              },
            },
          },
        },
        { kind: 'insertNode', node: candidateNode('text-node', 'text') },
        {
          kind: 'setTextContent',
          nodeId: 'text-node',
          document: { paragraphs: [{ id: 'p-1', text: 'Hello' }] },
        },
        {
          kind: 'applyTextMark',
          nodeId: 'text-node',
          range: { paragraphId: 'p-1', from: 0, to: 5 },
          mark: {
            type: 'fontFamily',
            value: 'Inter',
            tokenRef: 'type.family',
          },
        },
      ],
    });

    if (!result.ok) throw new Error(result.diagnostics[0]?.message);
    expect(result.ok).toBe(true);
    await workspace.destroy();
  });

  it.each([
    [
      'font family',
      {
        kind: 'applyTextMark',
        nodeId: 'text-node',
        range: { paragraphId: 'p-1', from: 0, to: 1 },
        mark: { type: 'fontFamily', value: 'Unauthorized', tokenRef: null },
      },
    ],
    [
      'text token ref',
      {
        kind: 'applyTextMark',
        nodeId: 'text-node',
        range: { paragraphId: 'p-1', from: 0, to: 1 },
        mark: {
          type: 'fontFamily',
          value: 'Unauthorized',
          tokenRef: 'missing.path',
        },
      },
    ],
  ] as const)(
    'rejects an unauthorized %s before target writes',
    async (_family, markOperation) => {
      const workspace = await WorkspaceTesting.open({
        workspaceId: `candidate-unauthorized-${_family}`,
      });
      const page = workspace.getPages()[0]!;
      const before = Y.encodeStateAsUpdate(workspace.ydoc);
      const result = await applyCandidateOperations({
        workspace,
        page,
        resources: EMPTY_CONTEXT,
        operations: [
          { kind: 'insertNode', node: candidateNode('text-node', 'text') },
          {
            kind: 'setTextContent',
            nodeId: 'text-node',
            document: { paragraphs: [{ id: 'p-1', text: 'x' }] },
          },
          markOperation,
        ],
      });
      expect(result).toMatchObject({
        ok: false,
        diagnostics: [{ code: 'invalid-reference' }],
      });
      expect(Y.encodeStateAsUpdate(workspace.ydoc)).toEqual(before);
      await workspace.destroy();
    },
  );

  it('rejects node hyperlinks that do not resolve to an earlier or immutable node', async () => {
    const workspace = await WorkspaceTesting.open({
      workspaceId: 'candidate-missing-node-link',
    });
    const page = workspace.getPages()[0]!;
    const result = await applyCandidateOperations({
      workspace,
      page,
      resources: EMPTY_CONTEXT,
      operations: [
        { kind: 'insertNode', node: candidateNode('text-node', 'text') },
        {
          kind: 'setTextContent',
          nodeId: 'text-node',
          document: { paragraphs: [{ id: 'p-1', text: 'Jump' }] },
        },
        {
          kind: 'applyTextMark',
          nodeId: 'text-node',
          range: { paragraphId: 'p-1', from: 0, to: 4 },
          mark: {
            type: 'hyperlink',
            value: { type: 'node', value: 'missing-node' },
            tokenRef: null,
          },
        },
      ],
    });

    expect(result).toMatchObject({
      ok: false,
      diagnostics: [{ code: 'invalid-reference', operationIndex: 2 }],
    });
    expect(page.sceneGraph.getNode('text-node')).toBeUndefined();
    await workspace.destroy();
  });

  it('rejects a text mark token whose type is incompatible with the mark', async () => {
    const workspace = await WorkspaceTesting.open({
      workspaceId: 'candidate-incompatible-mark-token',
    });
    const page = workspace.getPages()[0]!;
    workspace.tokenStore.addSet(
      tokenSetFromPaths('frozen-vars', 'frozen', {
        'type.family': {
          name: 'type.family',
          type: 'fontFamily',
          value: { type: 'fontFamily', source: 'Inter' },
        },
      }),
    );
    const resources = createCandidateImmutableResourceContext({
      snapshot: { schemaVersion: 4, nodes: [], rootIds: [] },
      resources: createNativeSceneResourceBundle({
        schemaVersion: 2,
        fonts: [],
        images: [],
        tokenSets: [
          {
            id: 'frozen-vars',
            name: 'frozen',
            tokens: {
              'type.family': {
                name: 'type.family',
                type: 'fontFamily',
                value: { type: 'fontFamily', source: 'Inter' },
              },
            },
          },
        ],
        themes: [],
        themeGroups: [],
        activeThemes: [],
      }),
    });
    const result = await applyCandidateOperations({
      workspace,
      page,
      resources,
      operations: [
        { kind: 'insertNode', node: candidateNode('text-node', 'text') },
        {
          kind: 'setTextContent',
          nodeId: 'text-node',
          document: { paragraphs: [{ id: 'p-1', text: 'Size' }] },
        },
        {
          kind: 'applyTextMark',
          nodeId: 'text-node',
          range: { paragraphId: 'p-1', from: 0, to: 4 },
          mark: {
            type: 'fontSize',
            value: 16,
            tokenRef: 'type.family',
          },
        },
      ],
    });

    expect(result).toMatchObject({
      ok: false,
      diagnostics: [{ code: 'incompatible-target', operationIndex: 2 }],
    });
    await workspace.destroy();
  });

  it.each([
    [
      'image component source',
      {
        kind: 'insertNode',
        node: {
          ...candidateNode('unauthorized-image-node', 'image'),
          components: {
            ...candidateNode('unauthorized-image-node', 'image').components,
            image: { src: 'missing-image', fit: 'fill' },
          },
        },
      },
    ],
    [
      'image paint hash',
      {
        kind: 'insertNode',
        node: {
          ...candidateNode('unauthorized-image-paint'),
          components: {
            ...candidateNode('unauthorized-image-paint').components,
            fills: {
              fills: [
                {
                  referenceId: 'image-fill',
                  opacity: 1,
                  visible: true,
                  paint: {
                    type: 'image',
                    imageHash: 'b'.repeat(40),
                    scaleMode: 'fill',
                  },
                },
              ],
            },
          },
        },
      },
    ],
  ] as const)(
    'rejects an unauthorized %s before target writes',
    async (_family, operation) => {
      const workspace = await WorkspaceTesting.open({
        workspaceId: `candidate-unauthorized-${_family}`,
      });
      const page = workspace.getPages()[0]!;
      const before = Y.encodeStateAsUpdate(workspace.ydoc);
      const result = await applyCandidateOperations({
        workspace,
        page,
        resources: EMPTY_CONTEXT,
        operations: [operation],
      });

      expect(result).toMatchObject({
        ok: false,
        diagnostics: [{ code: 'invalid-reference', operationIndex: 0 }],
      });
      expect(Y.encodeStateAsUpdate(workspace.ydoc)).toEqual(before);
      await workspace.destroy();
    },
  );
});
