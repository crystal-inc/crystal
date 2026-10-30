import { describe, it, expect, vi } from 'vitest';
import * as Y from 'yjs';
import {
  yXmlFragmentToProsemirrorJSON,
  prosemirrorJSONToYXmlFragment,
} from 'y-prosemirror';
import {
  applyListKindToYFragment,
  applyMarkToYFragment,
  applyParagraphAttrToYFragment,
} from '../../../src/nodes/text/markOps';
import { textSchema } from '../../../src/nodes/text/schema';

function seedFragmentWithText(text: string): {
  ydoc: Y.Doc;
  fragment: Y.XmlFragment;
} {
  const ydoc = new Y.Doc();
  const fragment = ydoc.get('text-doc', Y.XmlFragment);
  const docNode = textSchema.nodes.doc!.create(null, [
    textSchema.nodes.paragraph!.create(
      null,
      text ? textSchema.text(text) : undefined,
    ),
  ]);
  prosemirrorJSONToYXmlFragment(textSchema, docNode.toJSON(), fragment);
  return { ydoc, fragment };
}

function seedFragmentWithTwoParagraphs(): {
  ydoc: Y.Doc;
  fragment: Y.XmlFragment;
} {
  const ydoc = new Y.Doc();
  const fragment = ydoc.get('text-doc', Y.XmlFragment);
  const docNode = textSchema.nodes.doc!.create(null, [
    textSchema.nodes.paragraph!.create(null, textSchema.text('one')),
    textSchema.nodes.paragraph!.create(null, textSchema.text('two')),
  ]);
  prosemirrorJSONToYXmlFragment(textSchema, docNode.toJSON(), fragment);
  return { ydoc, fragment };
}

describe('applyMarkToYFragment', () => {
  it('applies a mark with given value across the whole doc by default', () => {
    const { fragment } = seedFragmentWithText('Hello world');
    applyMarkToYFragment(fragment, 'fontSize', 24, {});
    const json = yXmlFragmentToProsemirrorJSON(fragment);
    const runs = json.content[0].content ?? [];
    expect(runs).toHaveLength(1);
    expect(
      runs[0].marks?.find((m: { type: string }) => m.type === 'fontSize')?.attrs
        ?.value,
    ).toBe(24);
  });

  it('clamps fontSize to the canonical range', () => {
    const { fragment } = seedFragmentWithText('Hello world');

    applyMarkToYFragment(fragment, 'fontSize', 200_000, {});

    const json = yXmlFragmentToProsemirrorJSON(fragment);
    const fontSize = json.content[0].content?.[0].marks?.find(
      (mark: { type: string }) => mark.type === 'fontSize',
    );
    expect(fontSize?.attrs?.value).toBe(100_000);
  });

  it('preserves the existing fontSize when a mutation receives an invalid value', () => {
    const { fragment } = seedFragmentWithText('Hello world');
    applyMarkToYFragment(fragment, 'fontSize', 24, {
      tokenRef: 'var.body.size',
    });

    applyMarkToYFragment(fragment, 'fontSize', Number.NaN, {
      tokenRef: 'var.invalid',
    });

    const json = yXmlFragmentToProsemirrorJSON(fragment);
    const fontSize = json.content[0].content?.[0].marks?.find(
      (mark: { type: string }) => mark.type === 'fontSize',
    );
    expect(fontSize?.attrs).toMatchObject({
      value: 24,
      tokenRef: 'var.body.size',
    });
  });

  it('stamps tokenRef on the mark when provided', () => {
    const { fragment } = seedFragmentWithText('abc');
    applyMarkToYFragment(fragment, 'fontFamily', 'Inter', {
      tokenRef: 'var.brand.font',
    });
    const json = yXmlFragmentToProsemirrorJSON(fragment);
    const runs = json.content[0].content ?? [];
    const colorMark = runs[0].marks?.find(
      (m: { type: string }) => m.type === 'fontFamily',
    );
    expect(colorMark?.attrs?.value).toBe('Inter');
    expect(colorMark?.attrs?.tokenRef).toBe('var.brand.font');
  });

  it('honors range parameter — only affects characters within range', () => {
    const { fragment } = seedFragmentWithText('Hello world');
    applyMarkToYFragment(fragment, 'fontWeight', 700, {
      range: { from: 1, to: 6 },
    });
    const json = yXmlFragmentToProsemirrorJSON(fragment);
    const runs = json.content[0].content ?? [];
    expect(runs.length).toBeGreaterThanOrEqual(2);
    const boldRun = runs.find(
      (r: { marks?: { type: string; attrs?: { value?: unknown } }[] }) =>
        r.marks?.some((m) => m.type === 'fontWeight' && m.attrs?.value === 700),
    );
    expect(boldRun).toBeDefined();
  });
});

describe('applyParagraphAttrToYFragment', () => {
  it('applies textAlign to every paragraph in the whole doc', () => {
    const { fragment } = seedFragmentWithTwoParagraphs();
    applyParagraphAttrToYFragment(fragment, 'textAlign', 'center');
    const json = yXmlFragmentToProsemirrorJSON(fragment);
    expect(json.content).toHaveLength(2);
    expect(json.content[0].attrs?.textAlign).toBe('center');
    expect(json.content[1].attrs?.textAlign).toBe('center');
  });

  it('applies textAlign only to paragraphs within the given range', () => {
    const { fragment } = seedFragmentWithTwoParagraphs();
    // Range 0–5 covers only the first paragraph ("one" = 3 chars inside para, plus
    // the paragraph open/close tokens). Paragraph 2 starts after position 5.
    applyParagraphAttrToYFragment(fragment, 'textAlign', 'right', {
      range: { from: 0, to: 5 },
    });
    const json = yXmlFragmentToProsemirrorJSON(fragment);
    expect(json.content[0].attrs?.textAlign).toBe('right');
    // Second paragraph retains default
    expect(json.content[1].attrs?.textAlign).toBe('left');
  });

  it('preserves numeric paragraphSpacing on paragraph attrs', () => {
    const { fragment } = seedFragmentWithTwoParagraphs();
    applyParagraphAttrToYFragment(fragment, 'paragraphSpacing', 12);
    const json = yXmlFragmentToProsemirrorJSON(fragment);
    expect(json.content[0].attrs?.paragraphSpacing).toBe(12);
    expect(json.content[1].attrs?.paragraphSpacing).toBe(12);
  });
});

describe('applyListKindToYFragment', () => {
  it('switches whole-document list kinds without creating invalid text selections', () => {
    const { fragment } = seedFragmentWithText('Hello');
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);

    applyListKindToYFragment(fragment, 'bullet');
    applyListKindToYFragment(fragment, 'ordered');
    applyListKindToYFragment(fragment, 'none');

    expect(warn).not.toHaveBeenCalledWith(
      expect.stringContaining('TextSelection endpoint not pointing'),
    );
    expect(yXmlFragmentToProsemirrorJSON(fragment).content[0].type).toBe(
      'paragraph',
    );
    warn.mockRestore();
  });
});
