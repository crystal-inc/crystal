import type { FigmaNodeChange as NodeChange, FigmaNumberValue } from './parseFigFile';
import type { TextComponent } from '@repo/engine/nodes';

// Order matters: substring matching means longer/more-specific keys must come
// first so e.g. "ExtraBold" doesn't get short-circuited by "Bold".
const fontWeightMap: Record<string, number> = {
  ExtraLight: 200,
  UltraLight: 200,
  ExtraBold: 800,
  UltraBold: 800,
  SemiBold: 600,
  DemiBold: 600,
  Thin: 100,
  Light: 300,
  Regular: 400,
  Medium: 500,
  Bold: 700,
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

// Resolves a Figma sized number to a concrete engine value. Only PIXELS
// units are honored today; AUTO and PERCENT have no engine representation,
// so the caller's fallback wins.
function convertFigmaNumber<F>(nv: FigmaNumberValue | undefined, fallback: F): number | F {
  return nv?.units === 'PIXELS' ? nv.value : fallback;
}

// Engine renders numeric lineHeight as a multiplier of fontSize
// (TextShape: text.lineHeight * text.fontSize). Figma's PIXELS lineHeight
// is absolute, so we divide at import to preserve the authored height.
function convertLineHeight(
  lh: FigmaNumberValue | undefined,
  fontSize: number,
): number | 'auto' {
  if (lh?.units === 'PIXELS' && fontSize > 0) return lh.value / fontSize;
  return 'auto';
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
  const fontSize = node.fontSize ?? 14;
  return {
    content: node.textData?.characters ?? '',
    fontSize,
    fontFamily: node.fontName?.family ?? 'Inter',
    fontWeight: parseFontWeight(node.fontName?.style),
    lineHeight: convertLineHeight(node.lineHeight, fontSize),
    letterSpacing: convertFigmaNumber(node.letterSpacing, 0),
    paragraphSpacing: node.paragraphSpacing ?? 0,
    textAlign: convertTextAlign(node.textAlignHorizontal),
    verticalAlign: convertVerticalAlign(node.textAlignVertical),
    autoResize: convertAutoResize(node.textAutoResize),
    textDecoration: convertTextDecoration(node.textDecoration),
    textTransform: convertTextCase(node.textCase),
  };
}
