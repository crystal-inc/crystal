import { paragraphLayoutCss } from '../nodes/text/paragraphLayoutCss';
import type { Node as PMNode } from 'prosemirror-model';
import type { BaseNode } from '../nodes/types';
import { textSchema } from '../nodes/text/schema';
import { textFragmentToPmJson } from '../nodes/text/textDocFragment';
import {
  DEFAULT_FONT_FAMILY,
  DEFAULT_FONT_WEIGHT,
  resolveLeafFontTuple,
} from '../nodes/text/fontDefaults';
import { DEFAULT_TEXT_FONT_SIZE } from '../nodes/text/textCreationProperties';
import { textGlyphColor } from '../nodes/text/textGlyphColor';
import {
  colorCss,
  cssString,
  escapeHtml,
  number,
  safeLink,
  TEXT_COLOR_VARIABLE,
} from './format';
import type { HtmlFontTuple } from './types';

export function emitHtmlText(
  node: BaseNode,
  useFont: (tuple: HtmlFontTuple) => void,
): string {
  const text = node.components.text;
  if (!text) return '';
  const doc = textSchema.nodeFromJSON(textFragmentToPmJson(text.doc));
  // The node's own fill paints the glyphs and overrides every run's colour
  // mark, exactly as the canvas resolves it; `colorOpacity` still applies.
  const glyph = textGlyphColor(node);
  const tokens: string[] = [];
  const stack: Array<{ node: PMNode; close?: string }> = [{ node: doc }];
  while (stack.length) {
    const entry = stack.pop()!;
    if (entry.close !== undefined) {
      tokens.push(entry.close);
      continue;
    }
    const current = entry.node;
    if (current.isText) {
      const tuple = resolveLeafFontTuple(
        current.marks.map((mark) => ({
          type: mark.type.name,
          attrs: mark.attrs,
        })),
        DEFAULT_FONT_FAMILY,
        DEFAULT_FONT_WEIGHT,
        false,
      );
      useFont(tuple);
      const style = [
        `font-family:${cssString(tuple.family)},sans-serif`,
        `font-weight:${number(tuple.weight)}`,
        `font-size:${DEFAULT_TEXT_FONT_SIZE}px`,
        `font-style:${tuple.italic ? 'italic' : 'normal'}`,
      ];
      let link: string | undefined;
      let opacity = 1;
      for (const mark of current.marks) {
        const v: unknown = mark.attrs.value;
        switch (mark.type.name) {
          case 'fontSize':
            if (typeof v === 'number') style.push(`font-size:${number(v)}px`);
            break;
          case 'color':
            if (
              glyph === undefined &&
              typeof v === 'string' &&
              /^#[a-f\d]{3,8}$/i.test(v)
            )
              style.push(`color:var(${TEXT_COLOR_VARIABLE},${v})`);
            break;
          case 'colorOpacity':
            if (typeof v === 'number') opacity = v;
            break;
          case 'letterSpacing': {
            const value = v as { unit?: string; value?: number } | null;
            if (typeof value?.value === 'number')
              style.push(
                `letter-spacing:${number(value.unit === 'percent' ? value.value / 100 : value.value)}${value.unit === 'percent' ? 'em' : 'px'}`,
              );
            break;
          }
          case 'lineHeight': {
            const value = v as { unit?: string; value?: number } | null;
            if (value?.unit === 'auto') style.push('line-height:normal');
            else if (typeof value?.value === 'number')
              style.push(
                `line-height:${number(value.unit === 'percent' ? value.value / 100 : value.value)}${value.unit === 'px' ? 'px' : ''}`,
              );
            break;
          }
          case 'textCase': {
            const css = {
              upper: 'uppercase',
              lower: 'lowercase',
              title: 'capitalize',
            }[String(v)];
            if (css) style.push(`text-transform:${css}`);
            if (v === 'small-caps') style.push('font-variant-caps:small-caps');
            break;
          }
          case 'textDecoration': {
            const css = {
              underline: 'underline',
              strike: 'line-through',
              'underline-strike': 'underline line-through',
            }[String(v)];
            if (css) style.push(`text-decoration-line:${css}`);
            break;
          }
          case 'textDecorationStyle':
            if (['solid', 'wavy', 'dotted', 'dashed'].includes(String(v)))
              style.push(`text-decoration-style:${String(v)}`);
            break;
          case 'textDecorationOffset':
            if (typeof v === 'number')
              style.push(`text-underline-offset:${number(v)}px`);
            break;
          case 'textDecorationThickness':
            if (typeof v === 'number')
              style.push(`text-decoration-thickness:${number(v)}px`);
            break;
          case 'textDecorationColor':
            if (
              typeof v === 'object' &&
              v !== null &&
              'r' in v &&
              'g' in v &&
              'b' in v &&
              'a' in v &&
              typeof v.r === 'number' &&
              typeof v.g === 'number' &&
              typeof v.b === 'number' &&
              typeof v.a === 'number'
            ) {
              style.push(
                `text-decoration-color:${colorCss({ r: v.r, g: v.g, b: v.b, a: v.a })}`,
              );
            }
            break;
          case 'textDecorationSkipInk':
            if (typeof v === 'boolean')
              style.push(`text-decoration-skip-ink:${v ? 'auto' : 'none'}`);
            break;
          case 'hyperlink': {
            const target = v as { type?: string; value?: string } | null;
            if (
              target?.type === 'url' &&
              typeof target.value === 'string' &&
              safeLink(target.value)
            )
              link = target.value;
            break;
          }
        }
      }
      if (opacity !== 1) style.push(`opacity:${number(opacity)}`);
      const run = `<span style="${escapeHtml(style.join(';'))}">${escapeHtml(current.text ?? '')}</span>`;
      tokens.push(
        link
          ? `<a href="${escapeHtml(link)}" rel="noopener noreferrer">${run}</a>`
          : run,
      );
      continue;
    }
    let open = '',
      close = '';
    switch (current.type.name) {
      case 'paragraph': {
        const align = ['left', 'center', 'right', 'justify'].includes(
          current.attrs.textAlign,
        )
          ? current.attrs.textAlign
          : 'left';
        const wrapCss = paragraphLayoutCss(
          align,
          current.attrs.textWrapStrategy,
          text.autoResize !== 'auto-width' && text.autoResize !== 'auto-both',
        );
        const first = current.firstChild;
        const tuple = resolveLeafFontTuple(
          first?.marks.map((mark) => ({
            type: mark.type.name,
            attrs: mark.attrs,
          })),
          DEFAULT_FONT_FAMILY,
          DEFAULT_FONT_WEIGHT,
          false,
        );
        const size: unknown = first?.marks.find(
          (mark) => mark.type.name === 'fontSize',
        )?.attrs.value;
        const line: unknown = first?.marks.find(
          (mark) => mark.type.name === 'lineHeight',
        )?.attrs.value;
        const height = line as { unit?: string; value?: number } | null;
        const lineCss =
          typeof height?.value === 'number'
            ? `${number(height.unit === 'percent' ? height.value / 100 : height.value)}${height.unit === 'px' ? 'px' : ''}`
            : 'normal';
        // Paragraph struts must use the run's metrics. A fixed 16px strut
        // silently enlarges small text and explicit short line heights.
        const base = `font-family:${cssString(tuple.family)},sans-serif;font-size:${number(typeof size === 'number' ? size : DEFAULT_TEXT_FONT_SIZE)}px;font-weight:${number(tuple.weight)};font-style:${tuple.italic ? 'italic' : 'normal'};line-height:${lineCss};`;
        open = `<p style="${escapeHtml(base)}text-align:${align};${wrapCss}text-indent:${number(Number(current.attrs.paragraphIndent ?? 0))}px;margin-bottom:${number(Number(current.attrs.paragraphSpacing ?? 0))}px">`;
        close = '</p>';
        break;
      }
      case 'bullet_list':
        open = '<ul>';
        close = '</ul>';
        break;
      case 'ordered_list':
        open = `<ol start="${number(Number(current.attrs.order ?? 1))}">`;
        close = '</ol>';
        break;
      case 'list_item':
        open = `<li style="margin-top:${number(Number(current.attrs.listSpacing ?? 0))}px">`;
        close = '</li>';
        break;
    }
    tokens.push(open);
    if (close) stack.push({ node: current, close });
    if (!current.childCount && current.type.name === 'paragraph')
      tokens.push('<br>');
    for (let i = current.childCount - 1; i >= 0; i--)
      stack.push({ node: current.child(i) });
  }
  const align = { top: 'flex-start', middle: 'center', bottom: 'flex-end' }[
    text.verticalAlign
  ];
  const wrap =
    text.autoResize === 'auto-width' || text.autoResize === 'auto-both'
      ? 'pre'
      : 'pre-wrap';
  const clamp =
    text.textTruncation === 'ending' && text.maxLines !== null
      ? `display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:${number(text.maxLines)};overflow:hidden;`
      : '';
  // Glyph colour reads `--crystal-text-color` first (see `TEXT_COLOR_VARIABLE`).
  const color =
    glyph === undefined
      ? ''
      : `color:var(${TEXT_COLOR_VARIABLE},${colorCss(glyph)});`;
  return `<div class="crystal-text" style="${color}justify-content:${align};white-space:${wrap}"><div style="${clamp}">${tokens.join('')}</div></div>`;
}
