import { textFills } from '@test/_textFills';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { EditorState } from 'prosemirror-state';
import type { EditorView } from 'prosemirror-view';
import * as Y from 'yjs';
import { textSchema } from '@repo/engine/nodes';
import { StoredMarkLiveEditSession } from '@/features/editor/core/text/applyTextEdit';
import {
  clearActiveTextEditingContext,
  setActiveTextEditingContext,
} from '@/features/text-editor/activeContext';

afterEach(() => clearActiveTextEditingContext());

function setup() {
  const doc = textSchema.nodes.doc!.create(null, [
    textSchema.nodes.paragraph!.create(),
  ]);
  let state = EditorState.create({ schema: textSchema, doc });
  const view = {
    get state() {
      return state;
    },
    dispatch(transaction: ReturnType<EditorState['tr']['setStoredMarks']>) {
      state = state.apply(transaction);
    },
  } as unknown as EditorView;
  const ydoc = new Y.Doc();
  const fragment = ydoc.get('text', Y.XmlFragment);
  const focus = vi.fn();
  Object.assign(view, { focus });
  setActiveTextEditingContext({ nodeId: 't1', view, fragment });
  return { view, ydoc, focus };
}

function storedValue(view: EditorView, markName: string): unknown {
  return view.state.storedMarks?.find((mark) => mark.type.name === markName)
    ?.attrs.value;
}

describe('StoredMarkLiveEditSession', () => {
  it('previews and ends at the cursor without mutating Yjs or creating an undoable document edit', () => {
    const { view, ydoc, focus } = setup();
    const before = Y.encodeStateVector(ydoc);
    const session = new StoredMarkLiveEditSession();

    session.begin();
    session.preview('fontSize', 24);
    session.preview('fontSize', 32);
    session.commit();

    expect(storedValue(view, 'fontSize')).toBe(32);
    expect(Y.encodeStateVector(ydoc)).toEqual(before);
    expect(focus).toHaveBeenCalledOnce();
  });

  it('clamps a fontSize preview to the canonical range', () => {
    const { view } = setup();
    const session = new StoredMarkLiveEditSession();

    session.begin();
    session.preview('fontSize', 200_000);
    session.commit();

    expect(storedValue(view, 'fontSize')).toBe(100_000);
  });

  it('preserves the existing stored fontSize when a preview receives an invalid value', () => {
    const { view } = setup();
    view.dispatch(
      view.state.tr.setStoredMarks([
        textSchema.marks.fontSize.create({
          value: 18,
          tokenRef: 'var.body.size',
        }),
      ]),
    );
    const session = new StoredMarkLiveEditSession();

    session.begin();
    session.preview('fontSize', Number.NaN, 'var.invalid');
    session.commit();

    const fontSize = view.state.storedMarks?.find(
      (mark) => mark.type.name === 'fontSize',
    );
    expect(fontSize?.attrs).toMatchObject({
      value: 18,
      tokenRef: 'var.body.size',
    });
  });

  it('restores the exact prior stored marks on cancel', () => {
    const { view } = setup();
    view.dispatch(
      view.state.tr.setStoredMarks([
        textSchema.marks.fontSize.create({ value: 18, tokenRef: null }),
        textSchema.marks.fills.create({
          value: textFills('#123456'),
          tokenRef: null,
        }),
      ]),
    );
    const before = view.state.storedMarks;
    const session = new StoredMarkLiveEditSession();

    session.begin();
    session.preview('fontSize', 40);
    session.cancel();

    expect(view.state.storedMarks).toEqual(before);
  });
});
