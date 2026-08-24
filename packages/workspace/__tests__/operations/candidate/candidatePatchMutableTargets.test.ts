import { textFragmentToPmJson } from '@repo/engine/nodes';
import { createTestNode as createNode } from '@repo/engine/testing';
import { createNativeSceneResourceBundle } from '@repo/engine/serialization';
import { describe, expect, it } from 'vitest';
import { WorkspaceTesting } from '../../../src/testing';
import type { WorkspacePage } from '../../../src/doc/WorkspacePage';
import {
  applyCandidateOperations,
  createCandidateImmutableResourceContext,
} from '../../../src/operations/candidate/applyCandidateOperations';
import {
  hashCandidateSourceMapProjection,
  snapshotCandidateSourceMap,
} from '../../../src/operations/candidate/candidateSourceMap';
import { EMPTY_CONTEXT, tokenSetFromPaths } from './_fixtures';

const EMPTY_SOURCE_MAP_HASH = hashCandidateSourceMapProjection(
  snapshotCandidateSourceMap(new Map()),
);

function patchAuthority(mutableBaseNodeIds: readonly string[]) {
  return {
    mode: 'candidate-patch',
    parentSourceMapHash: EMPTY_SOURCE_MAP_HASH,
    mutableBaseNodeIds: [...mutableBaseNodeIds],
    protectedProjectNodeIds: [],
    preconditions: [],
  } as const;
}

const solidFill = (referenceId: string, red: number) => ({
  referenceId,
  paint: { type: 'solid' as const, color: { r: red, g: 0, b: 0, a: 1 } },
  opacity: 1,
  visible: true,
});

describe('candidate-patch graph-backed mutable targets', () => {
  it('prepares a Property binding from the target node Theme snapshot', async () => {
    const workspace = await WorkspaceTesting.open({
      workspaceId: `patch-target-theme-${crypto.randomUUID()}`,
    });
    try {
      const page = workspace.getPages()[0]!;
      const rect = createNode('rect');
      rect.id = 'themed-rect';
      rect.components.themeOverrides = {
        overrides: { scheme: 'dark' },
      };
      page.sceneGraph.addNode(rect, null);

      const width = {
        name: 'layout.width',
        type: 'sizing' as const,
        value: { type: 'sizing' as const, source: '144px' },
      };
      workspace.tokenStore.addSet(
        tokenSetFromPaths('dimensions', 'Dimensions', {
          'layout.width': width,
        }),
      );
      workspace.tokenThemeStore.createGroup({ id: 'scheme', name: 'Scheme' });
      workspace.tokenThemeStore.createTokenTheme({
        id: 'light',
        name: 'Light',
        groupId: 'scheme',
        sets: [{ setId: 'dimensions', status: 'disabled' }],
      });
      workspace.tokenThemeStore.createTokenTheme({
        id: 'dark',
        name: 'Dark',
        groupId: 'scheme',
        sets: [{ setId: 'dimensions', status: 'enabled' }],
      });
      workspace.tokenThemeStore.selectTokenTheme('scheme', 'light');
      expect(workspace.tokenStore.getEnabledPaths()).not.toContain(
        'layout.width',
      );

      const resources = createCandidateImmutableResourceContext({
        snapshot: { schemaVersion: 4, nodes: [], rootIds: [] },
        resources: createNativeSceneResourceBundle({
          schemaVersion: 2,
          fonts: [],
          images: [],
          tokenSets: [
            {
              id: 'dimensions',
              name: 'Dimensions',
              tokens: { 'layout.width': width },
            },
          ],
          themes: [
            {
              id: 'light',
              name: 'Light',
              themeGroupId: 'scheme',
              tokenSetStatuses: [
                { tokenSetId: 'dimensions', status: 'disabled' },
              ],
            },
            {
              id: 'dark',
              name: 'Dark',
              themeGroupId: 'scheme',
              tokenSetStatuses: [
                { tokenSetId: 'dimensions', status: 'enabled' },
              ],
            },
          ],
          themeGroups: [
            { id: 'scheme', name: 'Scheme', themeIds: ['light', 'dark'] },
          ],
          activeThemes: [{ themeGroupId: 'scheme', themeId: 'light' }],
        }),
      });

      const result = await applyCandidateOperations({
        workspace,
        page,
        resources,
        authority: patchAuthority(['themed-rect']),
        operations: [
          {
            kind: 'applyToken',
            nodeId: 'themed-rect',
            binding: {
              setId: 'dimensions',
              path: 'layout.width',
              target: { kind: 'transform', field: 'width' },
            },
          },
        ],
      });

      expect(result.ok).toBe(true);
      expect(
        page.sceneGraph.getNode('themed-rect')?.components.transform.width,
      ).toBe(144);
    } finally {
      await workspace.destroy();
    }
  });

  it('updates one mutable rect in both the isolated dry run and target commit', async () => {
    const workspace = await WorkspaceTesting.open({
      workspaceId: `patch-target-${crypto.randomUUID()}`,
    });
    try {
      const page = workspace.getPages()[0]!;
      const rect = createNode('rect');
      rect.id = 'base-rect';
      page.sceneGraph.addNode(rect, null);
      let dryRunX: number | null = null;
      let targetX: number | null = null;
      let dryPage: WorkspacePage | null = null;

      const result = await applyCandidateOperations(
        {
          workspace,
          page,
          resources: EMPTY_CONTEXT,
          authority: patchAuthority(['base-rect']),
          operations: [
            {
              kind: 'updateComponent',
              nodeId: 'base-rect',
              patch: {
                component: 'transform',
                value: { x: 42, y: 3, width: 20, height: 10, rotation: 0 },
              },
            },
          ],
        },
        {
          afterDryRunOperationApplied: (_index) => {
            dryRunX =
              dryPage?.sceneGraph.getNode('base-rect')?.components.transform
                .x ?? null;
          },
          onDryRunWorkspaceCreated: (dryWorkspace) => {
            dryPage = dryWorkspace.getPages()[0]!;
          },
          afterTargetOperationApplied: () => {
            targetX =
              page.sceneGraph.getNode('base-rect')?.components.transform.x ??
              null;
          },
        },
      );

      expect(result.ok).toBe(true);
      expect(dryRunX).toBe(42);
      expect(targetX).toBe(42);
      expect(page.sceneGraph.getNode('base-rect')?.components.transform.x).toBe(
        42,
      );
    } finally {
      await workspace.destroy();
    }
  });

  it('updates a pre-existing collection item on a mutable node', async () => {
    const workspace = await WorkspaceTesting.open({
      workspaceId: `patch-collection-${crypto.randomUUID()}`,
    });
    try {
      const page = workspace.getPages()[0]!;
      const rect = createNode('rect');
      rect.id = 'base-rect';
      page.sceneGraph.addNode(rect, null);
      page.sceneGraph.replaceCollectionItems('base-rect', 'fills', [
        solidFill('existing-fill', 1),
      ]);

      const result = await applyCandidateOperations({
        workspace,
        page,
        resources: EMPTY_CONTEXT,
        authority: patchAuthority(['base-rect']),
        operations: [
          {
            kind: 'updateCollectionItem',
            nodeId: 'base-rect',
            itemId: 'existing-fill',
            patch: {
              collection: 'fills',
              value: solidFill('existing-fill', 0.25),
            },
          },
        ],
      });

      expect(result.ok).toBe(true);
      expect(
        page.sceneGraph.getNode('base-rect')?.components.fills?.fills[0],
      ).toMatchObject({
        referenceId: 'existing-fill',
        paint: { type: 'solid', color: { r: 0.25 } },
      });
    } finally {
      await workspace.destroy();
    }
  });

  it('keeps hydrated collection state synchronized across remove and insert', async () => {
    const workspace = await WorkspaceTesting.open({
      workspaceId: `patch-collection-sync-${crypto.randomUUID()}`,
    });
    try {
      const page = workspace.getPages()[0]!;
      const rect = createNode('rect');
      rect.id = 'base-rect';
      page.sceneGraph.addNode(rect, null);
      page.sceneGraph.replaceCollectionItems('base-rect', 'fills', [
        solidFill('reused-fill', 1),
      ]);

      const result = await applyCandidateOperations({
        workspace,
        page,
        resources: EMPTY_CONTEXT,
        authority: patchAuthority(['base-rect']),
        operations: [
          {
            kind: 'removeCollectionItem',
            nodeId: 'base-rect',
            itemId: 'reused-fill',
          },
          {
            kind: 'insertCollectionItem',
            nodeId: 'base-rect',
            item: {
              id: 'reused-fill',
              collection: 'fills',
              value: solidFill('reused-fill', 0.5),
            },
          },
        ],
      });

      expect(result.ok).toBe(true);
      expect(
        page.sceneGraph.getNode('base-rect')?.components.fills?.fills,
      ).toMatchObject([
        {
          referenceId: 'reused-fill',
          paint: { type: 'solid', color: { r: 0.5 } },
        },
      ]);
    } finally {
      await workspace.destroy();
    }
  });

  it('authors text and a paragraph attribute on a mutable graph-backed text node', async () => {
    const workspace = await WorkspaceTesting.open({
      workspaceId: `patch-text-${crypto.randomUUID()}`,
    });
    try {
      const page = workspace.getPages()[0]!;
      const text = createNode('text');
      text.id = 'base-text';
      page.sceneGraph.addNode(text, null);

      const result = await applyCandidateOperations({
        workspace,
        page,
        resources: EMPTY_CONTEXT,
        authority: patchAuthority(['base-text']),
        operations: [
          {
            kind: 'setTextContent',
            nodeId: 'base-text',
            document: { paragraphs: [{ id: 'p-1', text: 'Mutable' }] },
          },
          {
            kind: 'applyParagraphAttr',
            nodeId: 'base-text',
            paragraphId: 'p-1',
            attr: { type: 'textAlign', value: 'center' },
          },
        ],
      });

      expect(result.ok).toBe(true);
      expect(
        textFragmentToPmJson(
          page.sceneGraph.getNode('base-text')!.components.text!.doc,
        ),
      ).toMatchObject({
        content: [
          {
            attrs: { textAlign: 'center' },
            content: [{ text: 'Mutable' }],
          },
        ],
      });
    } finally {
      await workspace.destroy();
    }
  });

  it('keeps node-level applyToken available on a mutable graph-backed node', async () => {
    const workspace = await WorkspaceTesting.open({
      workspaceId: `patch-binding-${crypto.randomUUID()}`,
    });
    try {
      const page = workspace.getPages()[0]!;
      const rect = createNode('rect');
      rect.id = 'base-rect';
      page.sceneGraph.addNode(rect, null);
      page.sceneGraph.replaceCollectionItems('base-rect', 'fills', [
        solidFill('existing-fill', 0),
      ]);
      const brand = {
        name: 'brand',
        type: 'color' as const,
        value: { type: 'color' as const, source: '#ff0000' },
      };
      workspace.tokenStore.addSet(
        tokenSetFromPaths('frozen-vars', 'Frozen', { brand }),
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
              name: 'Frozen',
              tokens: { brand },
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
        authority: patchAuthority(['base-rect']),
        operations: [
          {
            kind: 'applyToken',
            nodeId: 'base-rect',
            binding: {
              setId: 'frozen-vars',
              path: 'brand',
              target: {
                kind: 'fill',
                fillKey: 'existing-fill',
                field: 'paint',
              },
            },
          },
        ],
      });

      expect(result.ok).toBe(true);
      expect(
        page.sceneGraph.getNode('base-rect')?.components.valueSources?.sources,
      ).toMatchObject({
        'fill:existing-fill:paint': { source: '{brand}' },
      });
      expect(
        page.sceneGraph.getNode('base-rect')?.components.fills?.fills[0],
      ).toMatchObject({
        paint: { type: 'solid', color: { r: 1, g: 0, b: 0, a: 1 } },
      });
    } finally {
      await workspace.destroy();
    }
  });

  it('refuses an authorized mutable id that is missing from the graph', async () => {
    const workspace = await WorkspaceTesting.open({
      workspaceId: `patch-missing-${crypto.randomUUID()}`,
    });
    try {
      const result = await applyCandidateOperations({
        workspace,
        page: workspace.getPages()[0]!,
        resources: EMPTY_CONTEXT,
        authority: patchAuthority(['missing-node']),
        operations: [
          {
            kind: 'updateComponent',
            nodeId: 'missing-node',
            patch: {
              component: 'transform',
              value: { x: 1, y: 0, width: 1, height: 1, rotation: 0 },
            },
          },
        ],
      });

      expect(result).toMatchObject({
        ok: false,
        diagnostics: [{ code: 'invalid-reference', operationIndex: 0 }],
      });
      expect(result.diagnostics[0]!.message).toContain(
        'Authorized mutable node "missing-node" does not exist',
      );
    } finally {
      await workspace.destroy();
    }
  });

  it('still refuses the same pre-existing target under candidate-create', async () => {
    const workspace = await WorkspaceTesting.open({
      workspaceId: `patch-create-refusal-${crypto.randomUUID()}`,
    });
    try {
      const page = workspace.getPages()[0]!;
      const rect = createNode('rect');
      rect.id = 'base-rect';
      page.sceneGraph.addNode(rect, null);

      const result = await applyCandidateOperations({
        workspace,
        page,
        resources: EMPTY_CONTEXT,
        authority: { mode: 'candidate-create' },
        operations: [
          {
            kind: 'updateComponent',
            nodeId: 'base-rect',
            patch: {
              component: 'transform',
              value: { x: 1, y: 0, width: 1, height: 1, rotation: 0 },
            },
          },
        ],
      });

      expect(result).toMatchObject({
        ok: false,
        diagnostics: [{ code: 'authority-violation', operationIndex: 0 }],
      });
      expect(page.sceneGraph.getNode('base-rect')?.components.transform.x).toBe(
        0,
      );
    } finally {
      await workspace.destroy();
    }
  });

  it('rejects duplicate reference ids while hydrating graph-backed validation state', async () => {
    const workspace = await WorkspaceTesting.open({
      workspaceId: `patch-duplicate-reference-${crypto.randomUUID()}`,
    });
    try {
      const page = workspace.getPages()[0]!;
      const rect = createNode('rect');
      rect.id = 'base-rect';
      page.sceneGraph.addNode(rect, null);
      page.sceneGraph.replaceCollectionItems('base-rect', 'fills', [
        solidFill('duplicate-ref', 0),
      ]);
      page.sceneGraph.replaceCollectionItems('base-rect', 'strokes', [
        {
          referenceId: 'duplicate-ref',
          paint: { type: 'solid', color: { r: 0, g: 0, b: 0, a: 1 } },
          weight: { kind: 'uniform', value: 1 },
          opacity: 1,
          visible: true,
          position: 'center',
        },
      ]);

      const result = await applyCandidateOperations({
        workspace,
        page,
        resources: EMPTY_CONTEXT,
        authority: patchAuthority(['base-rect']),
        operations: [
          {
            kind: 'updateComponent',
            nodeId: 'base-rect',
            patch: {
              component: 'transform',
              value: { x: 1, y: 0, width: 1, height: 1, rotation: 0 },
            },
          },
        ],
      });

      expect(result).toMatchObject({
        ok: false,
        diagnostics: [{ code: 'duplicate-id', operationIndex: 0 }],
      });
    } finally {
      await workspace.destroy();
    }
  });
});
