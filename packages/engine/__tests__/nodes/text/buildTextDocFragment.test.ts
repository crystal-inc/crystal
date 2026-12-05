const RED_FILLS = [
  {
    referenceId: 'text-fill',
    paint: { type: 'solid' as const, color: { r: 1, g: 0, b: 0, a: 1 } },
    opacity: 1,
    visible: true,
  },
];
import { describe, it, expect } from 'vitest';
import { yXmlFragmentToProsemirrorJSON } from 'y-prosemirror';
import { buildTextDocFragment } from '../../../src/nodes/text/buildTextDocFragment';

interface MarkJson {
  type: string;
  attrs?: Record<string, unknown>;
}
interface RunJson {
  type: 'text';
  text?: string;
  marks?: MarkJson[];
}
interface ParagraphJson {
  type: 'paragraph';
  attrs?: Record<string, unknown>;
  content?: RunJson[];
}

function toJson(fragment: ReturnType<typeof buildTextDocFragment>): {
  type: string;
  content?: ParagraphJson[];
} {
  return yXmlFragmentToProsemirrorJSON(fragment) as {
    type: string;
    content?: ParagraphJson[];
  };
}

describe('buildTextDocFragment', () => {
  it('builds a standalone marked paragraph and preserves attributes on an unmarked paragraph', () => {
    const fragment = buildTextDocFragment([
      {
        runs: [
          {
            text: 'Hello world',
            marks: [
              { type: 'fontSize', attrs: { value: 18, tokenRef: null } },
              { type: 'fills', attrs: { value: RED_FILLS, tokenRef: null } },
            ],
          },
        ],
      },
    ]);

    const json = toJson(fragment);
    expect(json.type).toBe('doc');
    expect(json.content).toHaveLength(1);
    const run = json.content?.[0]?.content?.[0];
    expect(fragment.toString()).toContain('Hello world');
    expect(run?.type).toBe('text');
    expect(run?.text).toBe('Hello world');
    expect(run?.marks?.find((m) => m.type === 'fontSize')?.attrs?.value).toBe(
      18,
    );
    expect(run?.marks?.find((m) => m.type === 'fills')?.attrs?.value).toEqual(
      RED_FILLS,
    );

    const attributed = buildTextDocFragment([
      {
        attrs: {
          textAlign: 'center',
          paragraphSpacing: 8,
          paragraphIndent: 12,
        },
        runs: [{ text: 'X', marks: [] }],
      },
    ]);

    const para = toJson(attributed).content?.[0];
    expect(para?.content?.[0]?.text).toBe('X');
    expect(para?.content?.[0]?.marks ?? []).toEqual([]);
    expect(para?.attrs?.textAlign).toBe('center');
    expect(para?.attrs?.paragraphSpacing).toBe(8);
    expect(para?.attrs?.paragraphIndent).toBe(12);
  });

  it('emits an empty paragraph (no content) when runs is empty', () => {
    const fragment = buildTextDocFragment([{ runs: [] }]);
    const para = toJson(fragment).content?.[0];
    expect(para?.type).toBe('paragraph');
    expect(para?.content ?? []).toHaveLength(0);
  });

  it('preserves the paragraph order for both all-populated and mixed input', () => {
    const fragment = buildTextDocFragment([
      { runs: [{ text: 'Line1', marks: [] }] },
      { runs: [{ text: 'Line2', marks: [] }] },
      { runs: [{ text: 'Line3', marks: [] }] },
    ]);

    const paras = toJson(fragment).content ?? [];
    expect(paras).toHaveLength(3);
    expect(paras[0]?.content?.[0]?.text).toBe('Line1');
    expect(paras[1]?.content?.[0]?.text).toBe('Line2');
    expect(paras[2]?.content?.[0]?.text).toBe('Line3');

    const mixed = buildTextDocFragment([
      { runs: [{ text: 'A', marks: [] }] },
      { runs: [] },
      { runs: [{ text: 'B', marks: [] }] },
    ]);

    const blocks = toJson(mixed).content ?? [];
    expect(blocks).toHaveLength(3);
    expect(blocks[0]?.content?.[0]?.text).toBe('A');
    expect(blocks[1]?.content ?? []).toHaveLength(0);
    expect(blocks[2]?.content?.[0]?.text).toBe('B');
  });
});
