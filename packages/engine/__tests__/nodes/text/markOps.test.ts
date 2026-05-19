import { describe, it, expect } from 'vitest';
import * as Y from 'yjs';
import { yXmlFragmentToProsemirrorJSON, prosemirrorJSONToYXmlFragment } from 'y-prosemirror';
import { applyMarkToYFragment } from '../../../src/nodes/text/markOps';
import { textSchema } from '../../../src/nodes/text/schema';

function seedFragmentWithText(text: string): { ydoc: Y.Doc; fragment: Y.XmlFragment } {
  const ydoc = new Y.Doc();
  const fragment = ydoc.get('text-doc', Y.XmlFragment);
  const docNode = textSchema.nodes.doc!.create(null, [
    textSchema.nodes.paragraph!.create(null, text ? textSchema.text(text) : undefined),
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
    expect(runs[0].marks?.find((m: { type: string }) => m.type === 'fontSize')?.attrs?.value).toBe(24);
  });

  it('stamps variableRef on the mark when provided', () => {
    const { fragment } = seedFragmentWithText('abc');
    applyMarkToYFragment(fragment, 'color', '#ff0000', { variableRef: 'var.brand.red' });
    const json = yXmlFragmentToProsemirrorJSON(fragment);
    const runs = json.content[0].content ?? [];
    const colorMark = runs[0].marks?.find((m: { type: string }) => m.type === 'color');
    expect(colorMark?.attrs?.value).toBe('#ff0000');
    expect(colorMark?.attrs?.variableRef).toBe('var.brand.red');
  });

  it('honors range parameter — only affects characters within range', () => {
    const { fragment } = seedFragmentWithText('Hello world');
    applyMarkToYFragment(fragment, 'fontWeight', 700, { range: { from: 1, to: 6 } });
    const json = yXmlFragmentToProsemirrorJSON(fragment);
    const runs = json.content[0].content ?? [];
    expect(runs.length).toBeGreaterThanOrEqual(2);
    const boldRun = runs.find((r: { marks?: { type: string; attrs?: { value?: unknown } }[] }) =>
      r.marks?.some(m => m.type === 'fontWeight' && m.attrs?.value === 700),
    );
    expect(boldRun).toBeDefined();
  });
});
