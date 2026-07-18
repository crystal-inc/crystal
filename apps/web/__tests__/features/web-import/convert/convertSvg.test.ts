import { describe, expect, it } from 'vitest';
import type { ImportWarning } from '@repo/engine/import';
import type { BaseNode } from '@repo/engine/nodes';
import {
  appendSvgVectorNodes,
  decodeSvgDataUrl,
  isSvgDataUrl,
} from '@/features/web-import/convert/convertSvg';

const MARKUP = '<svg width="24" height="24" viewBox="0 0 24 24"><path d="M0 0 L24 24"/></svg>';

describe('isSvgDataUrl', () => {
  it('matches svg data URLs (url-encoded and base64, with or without charset)', () => {
    expect(isSvgDataUrl('data:image/svg+xml,%3Csvg%3E')).toBe(true);
    expect(isSvgDataUrl('data:image/svg+xml;base64,AAAA')).toBe(true);
    expect(isSvgDataUrl('data:image/svg+xml;charset=utf-8,%3Csvg%3E')).toBe(true);
    expect(isSvgDataUrl('DATA:IMAGE/SVG+XML,%3Csvg%3E')).toBe(true);
  });

  it('does not match raster image data URLs or other strings', () => {
    expect(isSvgDataUrl('data:image/png;base64,AAAA')).toBe(false);
    expect(isSvgDataUrl('https://example.com/a.svg')).toBe(false);
    expect(isSvgDataUrl('data:image/svg+xmlnope')).toBe(false);
  });
});

describe('decodeSvgDataUrl', () => {
  it('decodes a URL-encoded svg data URL back to markup', () => {
    const url = `data:image/svg+xml,${encodeURIComponent(MARKUP)}`;
    expect(decodeSvgDataUrl(url)).toBe(MARKUP);
  });

  it('decodes a base64 svg data URL back to markup', () => {
    const url = `data:image/svg+xml;base64,${Buffer.from(MARKUP, 'utf8').toString('base64')}`;
    expect(decodeSvgDataUrl(url)).toBe(MARKUP);
  });

  it('decodes a base64 svg data URL that carries a charset', () => {
    const url = `data:image/svg+xml;charset=utf-8;base64,${Buffer.from(MARKUP, 'utf8').toString('base64')}`;
    expect(decodeSvgDataUrl(url)).toBe(MARKUP);
  });

  it('returns null for a non-svg data URL', () => {
    expect(decodeSvgDataUrl('data:image/png;base64,AAAA')).toBeNull();
  });

  it('returns null when there is no payload separator', () => {
    expect(decodeSvgDataUrl('data:image/svg+xml')).toBeNull();
  });
});

describe('appendSvgVectorNodes', () => {
  it('appends the vector subtree (parents first) sized to the placement rect', async () => {
    const nodes: BaseNode[] = [];
    const warnings: ImportWarning[] = [];
    const rootId = await appendSvgVectorNodes(
      MARKUP,
      { rect: { x: 10, y: 20, width: 48, height: 48 }, name: 'Logo', opacity: 0.4 },
      'parent-1',
      nodes,
      warnings,
    );

    const root = nodes.find((n) => n.id === rootId);
    expect(root?.type).toBe('frame');
    expect(root?.parentId).toBe('parent-1');
    expect(root?.name).toBe('Logo');
    expect(root?.components.transform).toMatchObject({ x: 10, y: 20, width: 48, height: 48 });
    expect(root?.components.appearance.opacity).toBe(0.4);

    // Root pushed before its descendants (insert order for the scene graph).
    expect(nodes[0]?.id).toBe(rootId);
    // The path child is present and parented under the root.
    const child = nodes.find((n) => n.parentId === rootId);
    expect(child?.type).toBe('path');
    // No transient field leaks into the flat array.
    expect((root as { _children?: unknown })._children).toBeUndefined();
  });

  it('reports skipped SVG features as warnings (never silent)', async () => {
    // `<text textLength>` imports the run but drops the unrepresentable text
    // feature — the engine's SVG importer records it in the skip report, which
    // must surface as a typed warning.
    const withText =
      '<svg width="24" height="24" viewBox="0 0 24 24"><text x="0" y="10" textLength="20">hi</text></svg>';
    const nodes: BaseNode[] = [];
    const warnings: ImportWarning[] = [];
    await appendSvgVectorNodes(
      withText,
      { rect: { x: 0, y: 0, width: 24, height: 24 }, name: 'Label', opacity: 1 },
      null,
      nodes,
      warnings,
    );
    expect(warnings.some((w) => w.reason.includes('Label') && w.reason.includes('text'))).toBe(true);
  });
});
