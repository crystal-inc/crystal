/** @jest-environment jsdom */
import { afterEach, describe, expect, it } from 'vitest';
import { EditorState } from 'prosemirror-state';
import { EditorView } from 'prosemirror-view';
import { textSchema } from '@repo/engine/nodes';
import {
  FIRST_PARAGRAPH_CSS,
  paragraphSpacingDecorationPlugin,
} from '@/features/text-editor/paragraphSpacingDecoration';

/**
 * The editable lays paragraphs out as the canvas paints them: the spacing a
 * paragraph stores is the gap ABOVE it, and nothing is drawn above the first.
 */
const { nodes } = textSchema;
const paragraph = (text: string, paragraphSpacing: number) =>
  nodes.paragraph!.create({ paragraphSpacing }, [textSchema.text(text)]);

let view: EditorView | null = null;
let sheet: HTMLStyleElement | null = null;
afterEach(() => {
  view?.destroy();
  view = null;
  sheet?.remove();
  sheet = null;
});

/** The gap above each paragraph as laid out: the inline margin and the overlay's rule. */
const gapsAbove = (dom: HTMLElement): string[] =>
  [...dom.querySelectorAll('p')].map((p) => getComputedStyle(p).marginTop);

function mount(doc: ReturnType<typeof nodes.doc.create>): HTMLElement {
  sheet = document.createElement('style');
  sheet.textContent = FIRST_PARAGRAPH_CSS;
  document.head.appendChild(sheet);
  const host = document.createElement('div');
  document.body.appendChild(host);
  view = new EditorView(host, {
    state: EditorState.create({
      doc,
      plugins: [paragraphSpacingDecorationPlugin()],
    }),
  });
  return view.dom;
}

describe('editing overlay: paragraph spacing', () => {
  it('puts each paragraph spacing above it and none above the first', () => {
    const dom = mount(
      nodes.doc!.create(null, [
        paragraph('A', 10),
        paragraph('B', 10),
        paragraph('C', 24),
      ]),
    );
    expect(gapsAbove(dom)).toEqual(['0px', '10px', '24px']);
    for (const p of dom.querySelectorAll('p'))
      expect(getComputedStyle(p).marginBottom).toBe('0px');
  });

  it('counts a leading list paragraph as the first, as the painters do', () => {
    const list = nodes.bullet_list!.create(null, [
      nodes.list_item!.create(null, [paragraph('item', 8)]),
    ]);
    const dom = mount(nodes.doc!.create(null, [list, paragraph('after', 8)]));
    expect(gapsAbove(dom)).toEqual(['0px', '8px']);
  });

  it('follows the first paragraph when an edit puts another one first', () => {
    const dom = mount(
      nodes.doc!.create(null, [paragraph('A', 10), paragraph('B', 10)]),
    );
    view!.dispatch(view!.state.tr.insert(0, paragraph('new', 10)));
    expect(gapsAbove(dom)).toEqual(['0px', '10px', '10px']);
  });
});
