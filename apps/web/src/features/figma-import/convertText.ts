import type { FigmaNodeChange as NodeChange } from './parseFigFile';
import type { TextComponent } from '@repo/engine/nodes';

const fontWeightMap: Record<string, number> = {
  Thin: 100,
  ExtraLight: 200,
  UltraLight: 200,
  Light: 300,
  Regular: 400,
  Medium: 500,
  SemiBold: 600,
  DemiBold: 600,
  Bold: 700,
  ExtraBold: 800,
  UltraBold: 800,
  Black: 900,
  Heavy: 900,
};

function parseFontWeight(style: string | undefined): number {
  if (!style) return 400;

  for (const [key, weight] of Object.entries(fontWeightMap)) {
    if (style.includes(key)) return weight;
  }
  return 400;
}

function convertTextAlign(align: string | undefined): TextComponent['textAlign'] {
  switch (align) {
    case 'CENTER': return 'center';
    case 'RIGHT': return 'right';
    case 'LEFT':
    case 'JUSTIFIED': // engine has no justified alignment
    default: return 'left';
  }
}

function convertAutoResize(resize: string | undefined): TextComponent['autoResize'] {
  switch (resize) {
    case 'HEIGHT': return 'height';
    case 'WIDTH_AND_HEIGHT': return 'width';
    default: return 'fixed';
  }
}

function convertVerticalAlign(v: string | undefined): TextComponent['verticalAlign'] {
  switch (v) {
    case 'CENTER': return 'center';
    case 'BOTTOM': return 'bottom';
    default: return 'top';
  }
}

function convertLineHeight(lh: NodeChange['lineHeight']): number | 'auto' {
  if (!lh) return 'auto';
  if (lh.units === 'PIXELS') return lh.value;
  return 'auto'; // AUTO or PERCENT — engine has no relative line-height
}

function convertLetterSpacing(ls: NodeChange['letterSpacing']): number {
  if (!ls) return 0;
  if (ls.units === 'PIXELS') return ls.value;
  return 0; // PERCENT — engine has no relative letter-spacing
}

function convertTextDecoration(d: string | undefined): TextComponent['textDecoration'] {
  switch (d) {
    case 'UNDERLINE': return 'underline';
    case 'STRIKETHROUGH': return 'strikethrough';
    default: return 'none';
  }
}

function convertTextCase(c: string | undefined): TextComponent['textTransform'] {
  switch (c) {
    case 'UPPER': return 'uppercase';
    case 'LOWER': return 'lowercase';
    case 'TITLE': return 'capitalize';
    default: return 'none'; // ORIGINAL, SMALL_CAPS, SMALL_CAPS_FORCED — engine has no small-caps
  }
}

export function convertText(node: NodeChange): TextComponent {
  return {
    content: node.textData?.characters ?? '',
    fontSize: node.fontSize ?? 14,
    fontFamily: node.fontName?.family ?? 'Inter',
    fontWeight: parseFontWeight(node.fontName?.style),
    lineHeight: convertLineHeight(node.lineHeight),
    letterSpacing: convertLetterSpacing(node.letterSpacing),
    paragraphSpacing: node.paragraphSpacing ?? 0,
    textAlign: convertTextAlign(node.textAlignHorizontal),
    verticalAlign: convertVerticalAlign(node.textAlignVertical),
    autoResize: convertAutoResize(node.textAutoResize),
    textDecoration: convertTextDecoration(node.textDecoration),
    textTransform: convertTextCase(node.textCase),
  };
}
