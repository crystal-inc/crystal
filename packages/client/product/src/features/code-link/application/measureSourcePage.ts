import { sourceScreenNodeId } from './sourceScreenNodeId';
import type { SourceRef, WebNode } from '@repo/code-link/source-web';
import {
  canonicalizeTextDoc,
  crystalNodeFromBaseNode,
  emptyDocument,
  parentKey,
  type CrystalAttrValue,
  type CrystalNode,
} from '@repo/crystal-format';
import type { ImportWarning } from '@repo/engine/import';
import type { BaseNode } from '@repo/engine/nodes';
import { cssToRgba, rgbaToHex8, solidFill } from '@repo/paint';
import { parseBackground, parseBoxShadows } from '@repo/web-capture/css-paints';
import {
  appendSvgVectorNodes,
  convertEffects,
  convertFills,
  firstFontFamily,
} from '@repo/workspace/web-import';
import type { ImportedSourcePage } from './importSourceWebProject';

type Box = Pick<DOMRect, 'x' | 'y' | 'width' | 'height'>;
const pixels = (value: string) => parseFloat(value) || 0;
function color(value: string) {
  const c = cssToRgba(value);
  return c && c.a > 0 ? rgbaToHex8(c) : undefined;
}
function bounds(box: Box, parent: Box) {
  return {
    x: box.x - parent.x,
    y: box.y - parent.y,
    w: box.width,
    h: box.height,
  };
}

function framePaint(
  style: CSSStyleDeclaration,
  box: Box,
  issue: (msg: string) => void,
) {
  const attrs: Record<string, CrystalAttrValue> = {
    fill: color(style.backgroundColor) ?? [],
    clip: ['hidden', 'clip', 'auto', 'scroll'].includes(style.overflowX),
  };
  const opacity = Number(style.opacity);
  if (opacity !== 1) attrs.opacity = opacity;
  const border = color(style.borderTopColor);
  if (border && pixels(style.borderTopWidth)) {
    attrs.stroke = border;
    attrs.strokeWidth = pixels(style.borderTopWidth);
    attrs.strokeAlign = 'inside';
  }
  const radii = [
    style.borderTopLeftRadius,
    style.borderTopRightRadius,
    style.borderBottomRightRadius,
    style.borderBottomLeftRadius,
  ].map(
    (v) =>
      pixels(v) * (v.endsWith('%') ? Math.min(box.width, box.height) / 100 : 1),
  );
  if (radii.some((n) => n > 0)) attrs.radius = radii;
  if (style.backgroundImage !== 'none') {
    const bg = parseBackground(
      style.backgroundImage,
      style.backgroundSize,
      box.width,
      box.height,
    );
    const under = cssToRgba(style.backgroundColor);
    const fills = convertFills(bg.fills);
    if (under && under.a > 0) fills.unshift(solidFill(under));
    attrs.fill = fills as unknown as CrystalAttrValue;
    if (bg.unsupported.length || bg.imageLayers.length)
      issue('Some background image layers could not be imported.');
  }
  if (style.boxShadow !== 'none')
    attrs.effects = convertEffects(
      parseBoxShadows(style.boxShadow),
    ) as unknown as CrystalAttrValue;
  return attrs;
}
function textDocument(characters: string, style: CSSStyleDeclaration) {
  const fg = cssToRgba(style.color);
  const marks = Object.entries({
    fontFamily: firstFontFamily(style.fontFamily),
    fontSize: pixels(style.fontSize),
    fontWeight: pixels(style.fontWeight) || 400,
    ...(style.fontStyle === 'italic' ? { fontStyle: 'italic' } : {}),
    ...(fg ? { fills: [solidFill(fg)] } : {}),
    ...(style.lineHeight.endsWith('px')
      ? { lineHeight: { unit: 'px', value: pixels(style.lineHeight) } }
      : {}),
    ...(style.letterSpacing.endsWith('px')
      ? { letterSpacing: { unit: 'px', value: pixels(style.letterSpacing) } }
      : {}),
  }).map(([type, value]) => ({ type, attrs: { value, tokenRef: null } }));
  return canonicalizeTextDoc({
    type: 'doc',
    content: characters.split('\n').map((text) => ({
      type: 'paragraph',
      content: text ? [{ type: 'text', text, marks }] : [],
    })),
  });
}

export async function measureSourcePage(
  doc: Document,
  refs: ReadonlyMap<Node, WebNode>,
  options: {
    pageId: string;
    title: string;
    lineAt(file: string, offset: number): number;
    issue(message: string): void;
    source: SourceRef;
  },
): Promise<ImportedSourcePage | undefined> {
  const { pageId, title, source, issue } = options;
  const view = doc.defaultView!;
  const nodes = new Map<string, CrystalNode>();
  const childOrder = new Map<string, string[]>();
  const locations: ImportedSourcePage['locations'] = {};
  const nextId = () => sourceScreenNodeId(pageId, nodes.size);
  function add(node: CrystalNode, ref: SourceRef) {
    nodes.set(node.id, node);
    const key = parentKey(pageId, node.parentId);
    const children = childOrder.get(key);
    if (children) children.push(node.id);
    else childOrder.set(key, [node.id]);
    locations[node.id] = { ...ref, line: options.lineAt(ref.file, ref.start) };
  }
  const size = {
    x: 0,
    y: 0,
    width: view.innerWidth,
    height: Math.max(view.innerHeight, doc.documentElement.scrollHeight),
  };
  const viewport = nextId();
  const canvasFill =
    color(view.getComputedStyle(doc.documentElement).backgroundColor) ??
    color(view.getComputedStyle(doc.body).backgroundColor) ??
    '#ffffff';
  add(
    {
      id: viewport,
      type: 'frame',
      parentId: null,
      pageId,
      attrs: {
        name: title,
        ...bounds(size, size),
        fill: canvasFill,
        clip: true,
      },
      text: null,
    },
    source,
  );

  function addText(
    chars: string,
    rect: Box,
    parent: string,
    parentBox: Box,
    style: CSSStyleDeclaration,
    ref: SourceRef,
  ) {
    if (!chars.trim() || !rect.width || !rect.height) return;
    add(
      {
        id: nextId(),
        type: 'text',
        parentId: parent,
        pageId,
        attrs: {
          name: chars.trim().slice(0, 70),
          ...bounds(rect, parentBox),
          autoResize: 'fixed',
        },
        text: textDocument(chars, style),
      },
      ref,
    );
  }
  async function visit(
    node: Node,
    parentId: string,
    parentBox: Box,
    inherited: CSSStyleDeclaration,
  ) {
    const ref = refs.get(node);
    if (node.nodeType === 3) {
      if (!ref || inherited.visibility !== 'visible') return;
      const chars = node.nodeValue ?? '';
      if (!chars.trim()) return;
      const range = doc.createRange();
      range.selectNodeContents(node);
      const text = /^(pre|pre-wrap|break-spaces)$/.test(inherited.whiteSpace)
        ? chars
        : chars.replace(/[\t\r\n ]+/g, ' ');
      addText(
        text,
        range.getBoundingClientRect(),
        parentId,
        parentBox,
        inherited,
        ref.source,
      );
      return;
    }
    if (node.nodeType !== 1) return;
    const el = node as Element;
    const style = view.getComputedStyle(el);
    if (style.display === 'none' || style.contentVisibility === 'hidden')
      return;
    let id = parentId,
      box = parentBox;
    const isBox =
      ref && style.visibility === 'visible' && style.display !== 'contents';
    if (isBox) {
      const rect = el.getBoundingClientRect();
      const name =
        ref.unresolved ??
        (el.getAttribute('aria-label') ||
          el.getAttribute('alt') ||
          el.id ||
          ref.tag);
      if (el.localName === 'svg' && rect.width > 0 && rect.height > 0) {
        const result: BaseNode[] = [],
          warnings: ImportWarning[] = [];
        const ids = new Map<string, string>();
        // The SVG importer also serves paste and web import. Materialize inherited paint before serialization.
        for (const shape of [el, ...el.querySelectorAll('*')]) {
          const computed = view.getComputedStyle(shape);
          for (const key of ['fill', 'stroke', 'stroke-width']) {
            const value = computed.getPropertyValue(key);
            if (value && !value.includes('url('))
              shape.setAttribute(key, value);
          }
        }
        await appendSvgVectorNodes(
          new XMLSerializer().serializeToString(el),
          {
            name,
            opacity: Number(style.opacity),
            rect: {
              x: rect.x - parentBox.x,
              y: rect.y - parentBox.y,
              width: rect.width,
              height: rect.height,
            },
          },
          null,
          result,
          warnings,
        );
        for (const vector of result) {
          const original = crystalNodeFromBaseNode(vector, pageId);
          const newId = nextId();
          ids.set(original.id, newId);
          add(
            {
              ...original,
              id: newId,
              parentId: original.parentId
                ? ids.get(original.parentId)!
                : parentId,
            },
            ref.source,
          );
        }
        for (const warning of warnings)
          issue(ref.source.file + ': ' + warning.reason);
        return;
      }
      id = nextId();
      box = rect;
      const attrs = framePaint(style, rect, (why) =>
        issue(ref.source.file + ': ' + why),
      );
      if (el.localName === 'img' && el.hasAttribute('src')) {
        const fit = ['contain', 'cover'].includes(style.objectFit)
          ? style.objectFit
          : 'fill';
        add(
          {
            id,
            type: 'image',
            parentId,
            pageId,
            attrs: {
              ...attrs,
              ...bounds(rect, parentBox),
              name,
              src: el.getAttribute('src')!,
              fit,
            },
            text: null,
          },
          ref.source,
        );
        return;
      }
      add(
        {
          id,
          type: 'frame',
          parentId,
          pageId,
          attrs: { ...attrs, ...bounds(rect, parentBox), name },
          text: null,
        },
        ref.source,
      );
      const tag = el.localName;
      if (
        tag === 'input' ||
        tag === 'textarea' ||
        tag === 'img' ||
        tag === 'select'
      ) {
        const label =
          tag === 'select'
            ? (el as HTMLSelectElement).selectedOptions[0]?.textContent
            : tag === 'img'
              ? el.getAttribute('alt')
              : el.getAttribute('type') === 'password'
                ? ''
                : (el as HTMLInputElement).value ||
                  el.getAttribute('placeholder');
        const inset = pixels(style.paddingLeft) + pixels(style.borderLeftWidth);
        if (label)
          addText(
            label,
            {
              x: rect.x + inset,
              y: rect.y + pixels(style.paddingTop),
              width: Math.max(0, rect.width - inset),
              height: rect.height,
            },
            id,
            rect,
            style,
            ref.source,
          );
        return;
      }
    }
    for (const child of node.childNodes) await visit(child, id, box, style);
  }
  await visit(
    doc.body,
    viewport,
    size,
    view.getComputedStyle(doc.documentElement),
  );
  if (nodes.size === 1) {
    issue(source.file + ': No visible layers at the import viewport.');
    return;
  }
  return {
    pageId,
    title,
    document: {
      ...emptyDocument(),
      nodes,
      childOrder,
      pages: [{ id: pageId, name: title }],
    },
    locations,
  };
}
