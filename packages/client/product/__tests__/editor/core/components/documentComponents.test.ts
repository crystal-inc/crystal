import { afterEach, describe, expect, it } from 'vitest';
import { createInstanceNode } from '@repo/engine/nodes';
import { createTestNode } from '@repo/engine/testing';
import type { SceneGraph } from '@repo/engine/scene';
import {
  buildComponentTree,
  type ComponentFolderNode,
  listDocumentComponents,
  splitComponentName,
  type DocumentComponentEntry,
} from '@/features/editor/core/components/documentComponents';
import { openEditorDoc } from '../../../_editorDoc';

const BOX = { x: 0, y: 0, width: 120, height: 40, rotation: 0 } as const;

function addComponent(graph: SceneGraph, name: string, variants = 1) {
  const set = {
    ...createTestNode('frame', {
      componentSet: { defaultVariantId: '', variantAxes: [] },
    }),
    name,
  };
  graph.addNode(set);
  const variantIds: string[] = [];
  for (let i = 0; i < variants; i++) {
    const variant = {
      ...createTestNode('frame', {
        transform: { ...BOX },
        componentVariant: { coordinates: {} },
        children: { clipContent: false },
      }),
      name: `V${i}`,
    };
    graph.addNode(variant, set.id);
    variantIds.push(variant.id);
  }
  graph.updateComponent(set.id, 'componentSet', {
    defaultVariantId: variantIds[0]!,
  });
  return { setId: set.id, variantId: variantIds[0]! };
}

let cleanup: (() => void) | undefined;
afterEach(() => {
  cleanup?.();
  cleanup = undefined;
});

describe('splitComponentName', () => {
  it('reads the folder path from slashes', () => {
    expect(splitComponentName('Button')).toEqual({
      folder: null,
      label: 'Button',
    });
    expect(splitComponentName('Buttons / Primary')).toEqual({
      folder: 'Buttons',
      label: 'Primary',
    });
    expect(splitComponentName('Forms/Inputs/Text')).toEqual({
      folder: 'Forms/Inputs',
      label: 'Text',
    });
    expect(splitComponentName('/Lonely/')).toEqual({
      folder: null,
      label: 'Lonely',
    });
  });
});

describe('listDocumentComponents', () => {
  it('lists every component with its variants and usage across pages', async () => {
    const opened = await openEditorDoc('components-list');
    cleanup = opened.cleanup;
    const { doc, graph } = opened;
    const button = addComponent(graph, 'Buttons/Primary', 2);
    addComponent(graph, 'Card');
    graph.addNode(
      createInstanceNode({
        transform: { ...BOX, x: 400 },
        componentSetId: button.setId,
        variantId: button.variantId,
      }),
    );
    const second = doc.getPage(doc.addPage('Second'))!;
    second.sceneGraph.addNode(
      createInstanceNode({
        transform: { ...BOX },
        componentSetId: button.setId,
        variantId: button.variantId,
      }),
    );

    const entries = listDocumentComponents(doc);
    const byName = new Map(entries.map((entry) => [entry.name, entry]));
    expect([...byName.keys()].sort()).toEqual(['Buttons/Primary', 'Card']);
    expect(byName.get('Buttons/Primary')).toMatchObject({
      folder: 'Buttons',
      label: 'Primary',
      variantCount: 2,
      usageCount: 2,
      defaultVariantId: button.variantId,
      pageId: doc.getPages()[0]!.id,
    });
    expect(byName.get('Card')).toMatchObject({
      folder: null,
      usageCount: 0,
      variantCount: 1,
    });
  });
});

describe('listDocumentComponents on a library page', () => {
  it('lists a library component without a main component to open', async () => {
    const opened = await openEditorDoc('components-library');
    cleanup = opened.cleanup;
    const { doc, graph } = opened;
    addComponent(graph, 'Local');
    const library = doc.getPage(doc.ensureLibraryPage())!;
    addComponent(library.sceneGraph, 'Remote');
    const byName = new Map(
      listDocumentComponents(doc).map((entry) => [entry.name, entry]),
    );
    expect(byName.get('Local')?.revealable).toBe(true);
    expect(byName.get('Remote')?.revealable).toBe(false);
  });
});

describe('buildComponentTree', () => {
  const entry = (name: string): DocumentComponentEntry => ({
    pageId: 'p',
    revealable: true,
    pageName: 'Page',
    componentSetId: name,
    name,
    ...splitComponentName(name),
    defaultVariantId: 'v',
    variantCount: 1,
    usageCount: 0,
    revision: 0,
  });
  const entries = [
    entry('Card'),
    entry('Buttons/Secondary'),
    entry('Avatar'),
    entry('Buttons/Primary'),
    entry('Forms/Inputs/Text 10'),
    entry('Forms/Inputs/Text 2'),
    entry('Forms/Checkbox'),
  ];
  const outline = (node: ComponentFolderNode): unknown => ({
    [`${node.name || '/'} (${node.total})`]: [
      ...node.folders.map(outline),
      ...node.entries.map((e) => e.label),
    ],
  });

  it('nests folders by path, folders before components, in name order', () => {
    expect(outline(buildComponentTree(entries))).toEqual({
      '/ (7)': [
        { 'Buttons (2)': ['Primary', 'Secondary'] },
        {
          'Forms (3)': [{ 'Inputs (2)': ['Text 2', 'Text 10'] }, 'Checkbox'],
        },
        'Avatar',
        'Card',
      ],
    });
    expect(buildComponentTree(entries).folders[1]!.folders[0]!.path).toBe(
      'Forms/Inputs',
    );
  });

  it('shows empty folders, except in a search', () => {
    const tree = buildComponentTree([entry('Card')], '', ['Drafts', 'A/B']);
    expect(outline(tree)).toEqual({
      '/ (1)': [{ 'A (0)': [{ 'B (0)': [] }] }, { 'Drafts (0)': [] }, 'Card'],
    });
    expect(
      buildComponentTree([entry('Card')], 'card', ['Drafts']).folders,
    ).toEqual([]);
  });

  it('filters by the full name and drops emptied folders', () => {
    expect(outline(buildComponentTree(entries, 'inputs'))).toEqual({
      '/ (2)': [{ 'Forms (2)': [{ 'Inputs (2)': ['Text 2', 'Text 10'] }] }],
    });
    expect(buildComponentTree(entries, 'nothing').total).toBe(0);
  });
});
