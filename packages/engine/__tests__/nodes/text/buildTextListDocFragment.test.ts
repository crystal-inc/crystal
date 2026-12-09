import { describe, it, expect } from 'vitest';
import { yXmlFragmentToProsemirrorJSON } from 'y-prosemirror';
import {
  buildTextListDocFragment,
  type LineMeta,
} from '../../../src/nodes/text/buildTextListDocFragment';
import type { TextDocParagraph } from '../../../src/nodes/text/buildTextDocFragment';

interface MarkJson {
  type: string;
  attrs?: Record<string, unknown>;
}
interface Block {
  type: string;
  attrs?: Record<string, unknown>;
  text?: string;
  marks?: MarkJson[];
  content?: Block[];
}

function toJson(fragment: ReturnType<typeof buildTextListDocFragment>): Block {
  return yXmlFragmentToProsemirrorJSON(fragment) as Block;
}

function para(text: string): TextDocParagraph {
  return { runs: [{ text, marks: [] }] };
}

describe('buildTextListDocFragment', () => {
  it('emits a top-level paragraph then a bullet_list for [plain, unordered, unordered]', () => {
    const paragraphs = [para('intro'), para('one'), para('two')];
    const lines: LineMeta[] = [
      { type: 'plain', level: 0 },
      { type: 'unordered', level: 0 },
      { type: 'unordered', level: 0 },
    ];
    const doc = toJson(buildTextListDocFragment(paragraphs, lines));

    expect(doc.content?.[0]?.type).toBe('paragraph');
    const list = doc.content?.[1];
    expect(list?.type).toBe('bullet_list');
    expect(list?.content).toHaveLength(2);
    expect(list?.content?.[0]?.type).toBe('list_item');
    // Each item's first child is the paragraph carrying its text.
    expect(list?.content?.[0]?.content?.[0]?.content?.[0]?.text).toBe('one');
    expect(list?.content?.[1]?.content?.[0]?.content?.[0]?.text).toBe('two');
  });

  it('nests a deeper level inside the previous list_item and closes back up', () => {
    const paragraphs = [para('a'), para('a.1'), para('b')];
    const lines: LineMeta[] = [
      { type: 'unordered', level: 0 },
      { type: 'unordered', level: 1 },
      { type: 'unordered', level: 0 },
    ];
    const doc = toJson(buildTextListDocFragment(paragraphs, lines));

    const outer = doc.content?.[0];
    expect(outer?.type).toBe('bullet_list');
    // The outer list holds the level-0 items 'a' and 'b'.
    expect(outer?.content).toHaveLength(2);

    const firstItem = outer?.content?.[0];
    expect(firstItem?.content?.[0]?.content?.[0]?.text).toBe('a');
    // The nested list lives inside the first item, after its paragraph.
    const nested = firstItem?.content?.[1];
    expect(nested?.type).toBe('bullet_list');
    expect(nested?.content?.[0]?.content?.[0]?.content?.[0]?.text).toBe('a.1');

    // 'b' closed back up to the outer list.
    expect(outer?.content?.[1]?.content?.[0]?.content?.[0]?.text).toBe('b');
  });

  it('honours the ordered-list start offset via ordered_list.attrs.order', () => {
    const doc = toJson(
      buildTextListDocFragment(
        [para('third')],
        [{ type: 'ordered', level: 0, startOffset: 3 }],
      ),
    );
    const list = doc.content?.[0];
    expect(list?.type).toBe('ordered_list');
    expect(list?.attrs?.order).toBe(3);
  });

  it('defaults ordered_list order to 1 when no startOffset is given', () => {
    const doc = toJson(
      buildTextListDocFragment([para('x')], [{ type: 'ordered', level: 0 }]),
    );
    expect(doc.content?.[0]?.attrs?.order).toBe(1);
  });

  it('starts a fresh list when the kind switches at the same level', () => {
    const paragraphs = [para('bullet'), para('number')];
    const lines: LineMeta[] = [
      { type: 'unordered', level: 0 },
      { type: 'ordered', level: 0 },
    ];
    const doc = toJson(buildTextListDocFragment(paragraphs, lines));
    expect(doc.content?.[0]?.type).toBe('bullet_list');
    expect(doc.content?.[1]?.type).toBe('ordered_list');
  });

  it('preserves per-run marks inside list_items (composes with run grouping)', () => {
    const mixed: TextDocParagraph = {
      runs: [
        {
          text: 'Hello ',
          marks: [
            { type: 'fontWeight', attrs: { value: 400, tokenRef: null } },
          ],
        },
        {
          text: 'world',
          marks: [
            { type: 'fontWeight', attrs: { value: 700, tokenRef: null } },
          ],
        },
      ],
    };
    const doc = toJson(
      buildTextListDocFragment([mixed], [{ type: 'unordered', level: 0 }]),
    );
    const itemParagraph = doc.content?.[0]?.content?.[0]?.content?.[0];
    expect(itemParagraph?.type).toBe('paragraph');
    const runs = itemParagraph?.content ?? [];
    expect(runs).toHaveLength(2);
    expect(runs[0]?.text).toBe('Hello ');
    expect(
      runs[0]?.marks?.find((m) => m.type === 'fontWeight')?.attrs?.value,
    ).toBe(400);
    expect(runs[1]?.text).toBe('world');
    expect(
      runs[1]?.marks?.find((m) => m.type === 'fontWeight')?.attrs?.value,
    ).toBe(700);
  });

  it('clamps a skipped nesting jump (0 → 2) so no list is orphaned', () => {
    const paragraphs = [para('a'), para('deep')];
    const lines: LineMeta[] = [
      { type: 'unordered', level: 0 },
      { type: 'unordered', level: 2 }, // jumps past level 1
    ];
    const doc = toJson(buildTextListDocFragment(paragraphs, lines));
    const outer = doc.content?.[0];
    expect(outer?.type).toBe('bullet_list');
    // 'deep' nests one level under 'a' (clamped from the impossible level 2).
    const nested = outer?.content?.[0]?.content?.[1];
    expect(nested?.type).toBe('bullet_list');
    expect(nested?.content?.[0]?.content?.[0]?.content?.[0]?.text).toBe('deep');
  });

  it('carries paragraph attrs onto the list item paragraph', () => {
    const p: TextDocParagraph = {
      attrs: { textAlign: 'center' },
      runs: [{ text: 'c', marks: [] }],
    };
    const doc = toJson(
      buildTextListDocFragment([p], [{ type: 'unordered', level: 0 }]),
    );
    const itemParagraph = doc.content?.[0]?.content?.[0]?.content?.[0];
    expect(itemParagraph?.attrs?.textAlign).toBe('center');
  });
});
