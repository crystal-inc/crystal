import { describe, expect, it } from 'vitest';
import { emptyDocument, withNode } from '../../src/model/document';
import {
  MAX_VERBATIM_DATA_URL_CHARS,
  elideDocumentInlineData,
  elideInlineData,
  isInlineDataHandle,
  resolveInlineData,
} from '../../src/model/inlineData';
import type {
  CrystalAttrs,
  CrystalDocument,
  CrystalNode,
} from '../../src/model/types';
import { parse } from '../../src/text/parse';
import { print } from '../../src/text/print';

const PNG = `data:image/png;base64,${'iVBORw0KGgo'.repeat(400)}AA==`;
const TINY = 'data:image/gif;base64,R0lGODlhAQABAAAAACw=';

const image = (
  id: string,
  attrs: CrystalAttrs,
  parentId: string | null = null,
): CrystalNode => ({
  id,
  type: 'image',
  pageId: 'p1',
  parentId,
  attrs: { name: id, x: 0, y: 0, w: 10, h: 10, ...attrs },
  text: null,
});

function docWith(...nodes: CrystalNode[]): CrystalDocument {
  let doc: CrystalDocument = {
    ...emptyDocument(),
    pages: [{ id: 'p1', name: 'Home' }],
  };
  for (const node of nodes) doc = withNode(doc, node);
  return doc;
}

describe('inline data handles', () => {
  it('names a long data URL by media type, hash and decoded size, deterministically', () => {
    const elided = elideInlineData(image('a', { src: PNG }));
    const handle = elided.attrs.src as string;
    expect(isInlineDataHandle(handle)).toBe(true);
    expect(handle).toMatch(/^asset:image\/png;sha256=[0-9a-f]{24};bytes=\d+$/);
    const payload = PNG.slice(PNG.indexOf(',') + 1);
    expect(handle.endsWith(`;bytes=${(payload.length * 3) / 4 - 2}`)).toBe(
      true,
    );
    // A different node object carrying the same value gets the same handle.
    expect(elideInlineData(image('b', { src: PNG })).attrs.src).toBe(handle);
    expect(elideInlineData(image('c', { src: `${PNG}x` })).attrs.src).not.toBe(
      handle,
    );
  });

  it('keeps a small data URL verbatim and returns the very node when nothing is elided', () => {
    expect(TINY.length).toBeLessThanOrEqual(MAX_VERBATIM_DATA_URL_CHARS);
    const tiny = image('a', { src: TINY });
    expect(elideInlineData(tiny)).toBe(tiny);
    const plain = image('b', { src: 'https://example.com/a.png' });
    expect(elideInlineData(plain)).toBe(plain);
  });

  it('elides data URLs nested inside JSON-valued attributes and memoizes per node', () => {
    const node = image('a', {
      src: PNG,
      fill: [{ type: 'solid', color: '#000', meta: { url: PNG } }],
    });
    const elided = elideInlineData(node);
    expect(elideInlineData(node)).toBe(elided);
    expect(JSON.stringify(elided.attrs)).not.toContain('data:');
    expect(node.attrs.src).toBe(PNG);
  });

  it('resolves handles written back to the original data URL and reports unknown ones', () => {
    const doc = docWith(image('a', { src: PNG }));
    const text = print(elideDocumentInlineData(doc));
    expect(text).not.toContain('data:');
    const handle = elideInlineData(doc.nodes.get('a')!).attrs.src as string;
    const written = parse(
      `${text.replace('</Page>', `  <Image id="copy" x={0} y={0} w={1} h={1} src="${handle}" />\n  </Page>`)}`,
      { mode: 'strict' },
    );
    expect(written.ok).toBe(true);
    const resolved = resolveInlineData(written.doc, [doc]);
    expect(resolved.unresolved).toEqual([]);
    expect(resolved.doc.nodes.get('a')!.attrs.src).toBe(PNG);
    expect(resolved.doc.nodes.get('copy')!.attrs.src).toBe(PNG);

    const unknown = 'asset:image/png;sha256=000000000000000000000000;bytes=5';
    const missing = resolveInlineData(docWith(image('x', { src: unknown })), [
      doc,
    ]);
    expect(missing.unresolved).toEqual([unknown]);
    expect(missing.doc.nodes.get('x')!.attrs.src).toBe(unknown);
  });

  it('returns the fragment untouched when it carries no handle', () => {
    const fragment = docWith(image('a', { src: TINY }));
    expect(resolveInlineData(fragment, [fragment]).doc).toBe(fragment);
  });
});
