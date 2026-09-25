import { afterEach, describe, expect, it, vi } from 'vitest';
import { EditorState, type Transaction } from 'prosemirror-state';
import type { EditorView } from 'prosemirror-view';
import { WorkspaceTesting } from '@repo/workspace/testing';
import type { WorkspaceDoc } from '@repo/workspace';
import { buildTextDocFragment, textSchema } from '@repo/engine/nodes';
import { createTestNode } from '@repo/engine/testing';
import { applyMarkAtScope } from '@/features/editor/core/text/applyTextEdit';
import { setCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { attachSceneGraph } from '@/features/editor/core/stores/scene';
import {
  clearActiveTextEditingContext,
  setActiveTextEditingContext,
} from '@/features/text-editor/activeContext';

const cleanups: Array<() => void> = [];
const documents: WorkspaceDoc[] = [];

afterEach(async () => {
  clearActiveTextEditingContext();
  setCurrentDoc(null);
  for (const cleanup of cleanups.splice(0)) cleanup();
  for (const doc of documents.splice(0)) await doc.destroy();
  document.body.replaceChildren();
});

function installActiveView(
  nodeId: string,
  fragment: ReturnType<typeof buildTextDocFragment>,
) {
  const editor = document.createElement('div');
  editor.tabIndex = 0;
  document.body.append(editor);

  let state = EditorState.create({
    schema: textSchema,
    doc: textSchema.nodes.doc!.create(null, [
      textSchema.nodes.paragraph!.create(null, textSchema.text('Hello')),
    ]),
  });
  const focus = vi.fn(() => editor.focus());
  const view = {
    get state() {
      return state;
    },
    focus,
    isDestroyed: false,
    dispatch(transaction: Transaction) {
      state = state.apply(transaction);
    },
  } as unknown as EditorView;

  setActiveTextEditingContext({ nodeId, view, fragment });
  return { editor, view, focus };
}

async function openTextHarness() {
  const doc = await WorkspaceTesting.open({
    workspaceId: `apply-text-edit-${crypto.randomUUID()}`,
  });
  documents.push(doc);
  const page = doc.getPages()[0]!;
  const node = { ...createTestNode('text'), id: 'text-1' };
  node.components.text!.doc = buildTextDocFragment([
    { runs: [{ text: 'Hello', marks: [] }] },
  ]);
  page.sceneGraph.addNode(node);
  cleanups.push(attachSceneGraph(page.sceneGraph));
  setCurrentDoc(doc);
  return { doc, node };
}

function mountFocusedPickerOption(): HTMLButtonElement {
  const option = document.createElement('button');
  document.body.append(option);
  option.focus();
  return option;
}

describe('applyMarkAtScope focus policy', () => {
  it('returns focus to the active editor after a cursor mark and picker unmount', async () => {
    const fragment = buildTextDocFragment([
      { runs: [{ text: 'Hello', marks: [] }] },
    ]);
    const { editor, view } = installActiveView('text-1', fragment);
    const option = mountFocusedPickerOption();

    const pending = applyMarkAtScope(
      { kind: 'cursor', nodeId: 'text-1', pos: 3 },
      ['text-1'],
      'fontFamily',
      'Lobster',
    );
    expect(document.activeElement).toBe(editor);
    option.remove();
    await pending;

    expect(document.activeElement).toBe(editor);
    expect(
      view.state.storedMarks?.find((mark) => mark.type.name === 'fontFamily')
        ?.attrs.value,
    ).toBe('Lobster');
  });

  it('returns focus to the active editor after a range mark and picker unmount', async () => {
    const { node } = await openTextHarness();
    const { editor } = installActiveView(node.id, node.components.text!.doc);
    const option = mountFocusedPickerOption();

    const pending = applyMarkAtScope(
      { kind: 'range', nodeId: node.id, from: 1, to: 6 },
      [node.id],
      'fontFamily',
      'Lobster',
    );
    expect(document.activeElement).toBe(editor);
    option.remove();
    const result = await pending;

    expect(result.ok).toBe(true);
    expect(document.activeElement).toBe(editor);
  });

  it('does not focus an active editor for a different scope node', async () => {
    const fragment = buildTextDocFragment([
      { runs: [{ text: 'Second', marks: [] }] },
    ]);
    const active = installActiveView('text-2', fragment);
    const option = mountFocusedPickerOption();

    await applyMarkAtScope(
      { kind: 'cursor', nodeId: 'text-1', pos: 3 },
      ['text-1'],
      'fontFamily',
      'Lobster',
    );

    expect(active.focus).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(option);
  });

  it('does not return focus to a destroyed active view', async () => {
    const fragment = buildTextDocFragment([
      { runs: [{ text: 'Hello', marks: [] }] },
    ]);
    const active = installActiveView('text-1', fragment);
    const option = mountFocusedPickerOption();
    (active.view as unknown as { isDestroyed: boolean }).isDestroyed = true;

    await applyMarkAtScope(
      { kind: 'cursor', nodeId: 'text-1', pos: 3 },
      ['text-1'],
      'fontFamily',
      'Lobster',
    );

    expect(active.focus).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(option);
  });

  it('returns focus after a controlled range-mark failure closes the picker', async () => {
    const fragment = buildTextDocFragment([
      { runs: [{ text: 'Hello', marks: [] }] },
    ]);
    const { editor } = installActiveView('text-1', fragment);
    const option = mountFocusedPickerOption();

    const pending = applyMarkAtScope(
      { kind: 'range', nodeId: 'text-1', from: 1, to: 6 },
      ['text-1'],
      'fontFamily',
      'Lobster',
    );
    expect(document.activeElement).toBe(editor);
    option.remove();
    const result = await pending;

    expect(result.ok).toBe(false);
    expect(document.activeElement).toBe(editor);
  });

  it('never moves focus for a whole-node mark', async () => {
    const { node } = await openTextHarness();
    const active = installActiveView(node.id, node.components.text!.doc);
    const inspector = document.createElement('button');
    document.body.append(inspector);
    inspector.focus();

    const result = await applyMarkAtScope(
      { kind: 'whole' },
      [node.id],
      'fontFamily',
      'Lobster',
    );

    expect(result.ok).toBe(true);
    expect(active.focus).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(inspector);
  });
});
