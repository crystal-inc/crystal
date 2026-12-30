import { parse, type DefaultTreeAdapterMap } from 'parse5';
import type { WebNode, WebReadContext } from './model';
import { readStyleFile, sourceRef } from './templates';

/** parse5 supplies the HTML tree builder, entity decoding, and locations of authored nodes. */
export function readHtml(ctx: WebReadContext): WebNode[] {
  const document = parse(ctx.text, {
    sourceCodeLocationInfo: true,
    scriptingEnabled: false,
  });
  function visit(
    node: DefaultTreeAdapterMap['childNode'],
    visible: boolean,
  ): WebNode[] {
    const loc = node.sourceCodeLocation;
    const source = sourceRef(
      ctx.file,
      loc?.startOffset ?? 0,
      loc?.endOffset ?? ctx.text.length,
    );
    if (node.nodeName === '#text' && 'value' in node) {
      return visible ? [{ tag: '#text', text: node.value, source }] : [];
    }
    if (!('tagName' in node)) return [];
    const tag = node.tagName;
    const attrs = Object.fromEntries(node.attrs.map((a) => [a.name, a.value]));
    if (tag === 'style') {
      const css = node.childNodes
        .flatMap((n) =>
          'value' in n && n.nodeName === '#text' ? [n.value] : [],
        )
        .join('');
      ctx.stylesheet(css, ctx.file);
      return [];
    }
    if (
      tag === 'link' &&
      attrs.href &&
      attrs.rel?.toLowerCase().split(/\s+/).includes('stylesheet')
    ) {
      readStyleFile(ctx, attrs.href, source);
      return [];
    }
    if (['script', 'template', 'title', 'meta', 'link', 'base'].includes(tag))
      return [];
    const children = node.childNodes.flatMap((child) =>
      visit(child, visible && tag !== 'head'),
    );
    if (!visible || tag === 'head') return [];
    if (!loc) return children;
    return [{ tag, attrs, children, source }];
  }
  return document.childNodes.flatMap((node) => visit(node, true));
}
