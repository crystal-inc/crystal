import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import {
  applyMarkToYFragment,
  buildTextDocFragment,
  createNode,
  textFragmentToPmJson,
  type TextDocJson,
} from '@repo/engine/nodes';
import { LocalScene } from '@repo/engine/scene';
import { WorkspaceTesting } from '@repo/workspace/testing';
import { TextStyleLiveEditSession } from '@/features/editor/core/workspace/projections/TextStyleLiveEditProjection';

function markValue(doc: TextDocJson, markName: string): unknown {
  const pending: unknown[] = [doc];
  while (pending.length > 0) {
    const current = pending.pop();
    if (!current || typeof current !== 'object') continue;
    const record = current as Record<string, unknown>;
    const marks = record.marks;
    if (Array.isArray(marks)) {
      const mark = marks.find(
        (candidate) =>
          candidate !== null &&
          typeof candidate === 'object' &&
          (candidate as Record<string, unknown>).type === markName,
      ) as Record<string, unknown> | undefined;
      if (mark)
        return (mark.attrs as Record<string, unknown> | undefined)?.value;
    }
    const content = record.content;
    if (Array.isArray(content)) pending.push(...content);
  }
  return undefined;
}

function textWithMark(
  doc: TextDocJson,
  markName: string,
  value: unknown,
): string {
  let result = '';
  const pending: unknown[] = [doc];
  while (pending.length > 0) {
    const current = pending.shift();
    if (!current || typeof current !== 'object') continue;
    const record = current as Record<string, unknown>;
    const marks = Array.isArray(record.marks) ? record.marks : [];
    const matches = marks.some((candidate) => {
      if (!candidate || typeof candidate !== 'object') return false;
      const mark = candidate as Record<string, unknown>;
      return (
        mark.type === markName &&
        (mark.attrs as Record<string, unknown> | undefined)?.value === value
      );
    });
    if (matches && typeof record.text === 'string') result += record.text;
    if (Array.isArray(record.content)) pending.push(...record.content);
  }
  return result;
}

async function setup(options: { withFontSizeSource?: boolean } = {}) {
  const doc = await WorkspaceTesting.open({
    workspaceId: `text-style-preview-${crypto.randomUUID()}`,
  });
  const page = doc.getPages()[0]!;
  const node = createNode('text', {
    transform: { x: 0, y: 0, width: 200, height: 40, rotation: 0 },
  });
  node.id = 'text';
  node.components.text!.doc = buildTextDocFragment([
    {
      runs: [
        {
          text: 'Hello',
          marks: [
            {
              type: 'fontSize',
              attrs: { value: 16, variableRef: null },
            },
          ],
        },
      ],
    },
  ]);
  if (options.withFontSizeSource) {
    node.components.valueSources = {
      sources: { 'text:fontSize': { source: '{type.body}' } },
    };
  }
  page.sceneGraph.addNode(node);
  doc.undo.stopCapturing();
  const localScene = new LocalScene(page.sceneGraph);
  const session = new TextStyleLiveEditSession({
    doc,
    pageId: page.id,
    localScene,
  });
  return { doc, page, localScene, session };
}

describe('TextStyleLiveEditSession', () => {
  it('previews a semantic mark on an owner-scoped cloned fragment without writing Yjs', async () => {
    const { doc, page, localScene, session } = await setup();
    const before = Y.encodeStateVector(doc.ydoc);

    session.begin();
    session.preview({
      nodeIds: ['text'],
      scope: { kind: 'whole' },
      markName: 'fontSize',
      value: 24,
    });

    expect(
      markValue(
        textFragmentToPmJson(
          localScene.getEffectiveNode('text')!.components.text!.doc,
        ),
        'fontSize',
      ),
    ).toBe(24);
    expect(
      markValue(
        textFragmentToPmJson(
          page.sceneGraph.getNode('text')!.components.text!.doc,
        ),
        'fontSize',
      ),
    ).toBe(16);
    expect(Y.encodeStateVector(doc.ydoc)).toEqual(before);

    session.cancel();
    expect(localScene.isEmpty()).toBe(true);
    await doc.destroy();
  });

  it('commits once against the latest canonical fragment and preserves a concurrent mark', async () => {
    const { doc, page, localScene, session } = await setup();
    const beforeUndo = doc.undo.undoStackLength;
    session.begin();
    session.preview({
      nodeIds: ['text'],
      scope: { kind: 'whole' },
      markName: 'fontSize',
      value: 24,
    });
    applyMarkToYFragment(
      page.sceneGraph.getNode('text')!.components.text!.doc,
      'color',
      '#ff0000',
    );
    doc.undo.stopCapturing();

    await session.commit('Edit font size');

    const canonical = textFragmentToPmJson(
      page.sceneGraph.getNode('text')!.components.text!.doc,
    );
    expect(markValue(canonical, 'fontSize')).toBe(24);
    expect(markValue(canonical, 'color')).toBe('#ff0000');
    expect(doc.undo.undoStackLength).toBe(beforeUndo + 1);
    expect(localScene.isEmpty()).toBe(true);
    await doc.destroy();
  });

  it('keeps a range attached to the same text across a concurrent insertion and commits the rebased range', async () => {
    const { doc, page, localScene, session } = await setup();
    const beforeUndo = doc.undo.undoStackLength;
    session.begin();
    session.preview({
      nodeIds: ['text'],
      scope: { kind: 'range', nodeId: 'text', range: { from: 2, to: 5 } },
      markName: 'fontSize',
      value: 24,
    });
    expect(
      textWithMark(
        textFragmentToPmJson(
          localScene.getEffectiveNode('text')!.components.text!.doc,
        ),
        'fontSize',
        24,
      ),
    ).toBe('ell');

    const canonicalFragment =
      page.sceneGraph.getNode('text')!.components.text!.doc;
    const paragraph = canonicalFragment.get(0) as Y.XmlElement;
    const text = paragraph.get(0) as Y.XmlText;
    text.insert(0, 'X');
    doc.undo.stopCapturing();

    expect(
      textWithMark(
        textFragmentToPmJson(
          localScene.getEffectiveNode('text')!.components.text!.doc,
        ),
        'fontSize',
        24,
      ),
    ).toBe('ell');

    await session.commit('Edit font size');

    const committed = textFragmentToPmJson(
      page.sceneGraph.getNode('text')!.components.text!.doc,
    );
    expect(textWithMark(committed, 'fontSize', 24)).toBe('ell');
    expect(doc.undo.undoStackLength).toBe(beforeUndo + 1);
    await doc.destroy();
  });

  it('drops the complete preview and rejects commit when the target is deleted', async () => {
    const { doc, page, localScene, session } = await setup();
    session.begin();
    session.preview({
      nodeIds: ['text'],
      scope: { kind: 'whole' },
      markName: 'fontSize',
      value: 24,
    });

    page.sceneGraph.removeNode('text');

    expect(localScene.isEmpty()).toBe(true);
    expect(() => session.commit('Edit font size')).toThrow(
      'Text style live-edit target changed',
    );
    expect(localScene.isEmpty()).toBe(true);
    await doc.destroy();
  });

  it('previews and commits value-source detachment with the text mark as one action', async () => {
    const { doc, page, localScene, session } = await setup({
      withFontSizeSource: true,
    });
    doc.undo.stopCapturing();
    const beforeUndo = doc.undo.undoStackLength;

    session.begin();
    session.preview({
      nodeIds: ['text'],
      scope: { kind: 'whole' },
      markName: 'fontSize',
      value: 24,
      detachValueSource: {
        nodeId: 'text',
        target: { kind: 'text', field: 'fontSize' },
      },
    });

    expect(
      localScene.getEffectiveNode('text')!.components.valueSources!.sources[
        'text:fontSize'
      ],
    ).toBeUndefined();
    expect(
      page.sceneGraph.getNode('text')!.components.valueSources?.sources[
        'text:fontSize'
      ],
    ).toBeDefined();

    await session.commit('Edit font size');

    expect(
      page.sceneGraph.getNode('text')!.components.valueSources?.sources[
        'text:fontSize'
      ],
    ).toBeUndefined();
    expect(doc.undo.undoStackLength).toBe(beforeUndo + 1);
    await doc.destroy();
  });
});
