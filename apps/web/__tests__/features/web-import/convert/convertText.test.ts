import { describe, expect, it } from 'vitest';
import { textFragmentToPmJson } from '@repo/engine/nodes';
import type { WebImportLayerNode } from '@repo/api-contracts';
import { convertText } from '@/features/web-import/convert/convertText';

type WebTextNode = Extract<WebImportLayerNode, { kind: 'text' }>;

function textNode(text: Partial<WebTextNode['text']> & { characters: string }): WebTextNode {
  return {
    kind: 'text',
    name: 't',
    rect: { x: 0, y: 0, width: 100, height: 40 },
    opacity: 1,
    fills: [],
    cornerRadius: 0,
    text: { fontSize: 16, fontFamily: 'Inter', color: { r: 0, g: 0, b: 0, a: 1 }, ...text },
  };
}

/** Pull the first run's marks (type → value) and the paragraph attrs out of the doc fragment. */
function readDoc(node: WebTextNode) {
  const comp = convertText(node);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const json = textFragmentToPmJson(comp.doc) as any;
  const para = json.content[0];
  const run = para.content?.[0];
  const marks: Record<string, unknown> = {};
  for (const m of run?.marks ?? []) marks[m.type] = m.attrs.value;
  return { textAlign: para.attrs.textAlign as string, marks };
}

describe('convertText', () => {
  it('emits lineHeight / letterSpacing / textDecoration / textCase marks + paragraph align', () => {
    const { textAlign, marks } = readDoc(
      textNode({
        characters: 'Hi',
        fontSize: 40,
        lineHeight: { unit: 'px', value: 60 },
        letterSpacing: { unit: 'px', value: 2 },
        textAlign: 'center',
        textCase: 'upper',
        textDecoration: 'underline',
      }),
    );
    expect(textAlign).toBe('center');
    expect(marks.fontSize).toBe(40);
    expect(marks.lineHeight).toEqual({ unit: 'px', value: 60 });
    expect(marks.letterSpacing).toEqual({ unit: 'px', value: 2 });
    expect(marks.textDecoration).toBe('underline');
    expect(marks.textCase).toBe('upper');
  });

  it('passes through a percent line-height', () => {
    const { marks } = readDoc(textNode({ characters: 'x', lineHeight: { unit: 'percent', value: 150 } }));
    expect(marks.lineHeight).toEqual({ unit: 'percent', value: 150 });
  });

  it('omits optional marks and defaults alignment to left when nothing is captured', () => {
    const { textAlign, marks } = readDoc(textNode({ characters: 'plain' }));
    expect(textAlign).toBe('left');
    expect(marks.lineHeight).toBeUndefined();
    expect(marks.letterSpacing).toBeUndefined();
    expect(marks.textDecoration).toBeUndefined();
    expect(marks.textCase).toBeUndefined();
  });

  it('does not emit a textDecoration/textCase mark for the "none" value', () => {
    const { marks } = readDoc(textNode({ characters: 'x', textDecoration: 'none', textCase: 'none' }));
    expect(marks.textDecoration).toBeUndefined();
    expect(marks.textCase).toBeUndefined();
  });
});
