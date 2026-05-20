import * as Y from 'yjs';
import { prosemirrorJSONToYXmlFragment } from 'y-prosemirror';
import type { FigmaNodeChange as NodeChange, FigmaNumberValue } from './parseFigFile';
import type { TextComponent } from '@repo/engine/nodes';
import { textSchema } from '@repo/engine/nodes/text/schema';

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

function convertAutoResize(resize: string | undefined): TextComponent['autoResize'] {
  switch (resize) {
    case 'HEIGHT': return 'auto-height';
    case 'WIDTH_AND_HEIGHT': return 'auto-width';
    default: return 'fixed';
  }
}

function convertVerticalAlign(v: string | undefined): TextComponent['verticalAlign'] {
  switch (v) {
    case 'CENTER': return 'middle';
    case 'BOTTOM': return 'bottom';
    default: return 'top';
  }
}

// Resolves a sized number to a concrete engine value. Only PIXELS units are
// honored; AUTO and PERCENT have no engine representation.
function convertFigmaNumber<F>(nv: FigmaNumberValue | undefined, fallback: F): number | F {
  return nv?.units === 'PIXELS' ? nv.value : fallback;
}

// Engine renders numeric lineHeight as a multiplier of fontSize.
// Input absolute pixel lineHeight is divided at import to preserve authored height.
function convertLineHeight(
  lh: FigmaNumberValue | undefined,
  fontSize: number,
): number | 'auto' {
  if (lh?.units === 'PIXELS' && fontSize > 0) return lh.value / fontSize;
  return 'auto';
}

function convertTextAlign(align: string | undefined): 'left' | 'center' | 'right' {
  switch (align) {
    case 'CENTER': return 'center';
    case 'RIGHT': return 'right';
    default: return 'left';
  }
}

function convertTextDecoration(
  d: string | undefined,
): 'none' | 'underline' | 'strike' | 'underline-strike' {
  switch (d) {
    case 'UNDERLINE': return 'underline';
    case 'STRIKETHROUGH': return 'strike';
    default: return 'none';
  }
}

function convertTextCase(
  c: string | undefined,
): 'none' | 'uppercase' | 'lowercase' | 'capitalize' {
  switch (c) {
    case 'UPPER': return 'uppercase';
    case 'LOWER': return 'lowercase';
    case 'TITLE': return 'capitalize';
    default: return 'none';
  }
}

export function convertText(node: NodeChange): TextComponent {
  const fontSize = node.fontSize ?? 14;
  const fontFamily = node.fontName?.family ?? 'Inter';
  const fontWeight = parseFontWeight(node.fontName?.style);
  const lineHeight = convertLineHeight(node.lineHeight, fontSize);
  const letterSpacing = convertFigmaNumber(node.letterSpacing, 0);
  const textDecoration = convertTextDecoration(node.textDecoration);
  const textTransform = convertTextCase(node.textCase);
  const textAlign = convertTextAlign(node.textAlignHorizontal);
  const paragraphSpacing = node.paragraphSpacing ?? 0;
  const characters = node.textData?.characters ?? '';

  // Build a PM JSON doc with one paragraph containing the character run,
  // then hydrate a fresh Y.XmlFragment with it.
  const marks = [
    { type: 'fontSize',       attrs: { value: fontSize,       variableRef: null } },
    { type: 'fontFamily',     attrs: { value: fontFamily,     variableRef: null } },
    { type: 'fontWeight',     attrs: { value: fontWeight,     variableRef: null } },
    { type: 'lineHeight',     attrs: { value: lineHeight,     variableRef: null } },
    { type: 'letterSpacing',  attrs: { value: letterSpacing,  variableRef: null } },
    { type: 'textDecoration', attrs: { value: textDecoration, variableRef: null } },
    { type: 'textTransform',  attrs: { value: textTransform,  variableRef: null } },
  ];

  const docJson = {
    type: 'doc',
    content: [
      {
        type: 'paragraph',
        attrs: { textAlign, paragraphSpacing },
        content: characters.length > 0
          ? [{ type: 'text', marks, text: characters }]
          : [],
      },
    ],
  };

  // y-prosemirror requires a real Y.Doc; SceneGraph will round-trip the
  // fragment content into the workspace's Y.Doc on addNode.
  const tempDoc = new Y.Doc();
  const fragment = tempDoc.get('text-doc', Y.XmlFragment);
  prosemirrorJSONToYXmlFragment(textSchema, docJson, fragment);

  return {
    autoResize: convertAutoResize(node.textAutoResize),
    verticalAlign: convertVerticalAlign(node.textAlignVertical),
    textTruncation: 'none',
    maxLines: null,
    leadingTrim: 'none',
    hangingPunctuation: false,
    hangingList: false,
    doc: fragment,
  };
}
