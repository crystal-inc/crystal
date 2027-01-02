import {
  paperLayerName,
  parsePaperClipboard,
  readPaperClipboard,
} from '../paper/paperClipboard';
import { paperFormat } from '../paper/paperFormat';
import {
  htmlFragmentFormat,
  plainHtmlFormat,
  UNSEEN_HTML,
  type HtmlDesignFormat,
} from './htmlDesignFormat';

/** A design another tool, or a code editor, put on the clipboard. */
export interface RecognizedDesign {
  readonly format: HtmlDesignFormat;
  readonly text: string;
  readonly name: string;
  /** About the size it will have, for the frame that holds its place. */
  readonly size: { readonly width: number; readonly height: number };
}

const PAGE = { width: 1440, height: 900 };

/**
 * The design in a paste, or null when it is anything else. Ask while the paste event is handled
 * (`readPaperClipboard`).
 */
export function recognizeDesign(pasted: {
  readonly html: string;
  readonly plain: string;
}): Promise<RecognizedDesign | null> | null {
  const paper = readPaperClipboard(pasted);
  if (paper !== null)
    return Promise.resolve(paper).then((html) =>
      html ? paperDesign(html) : null,
    );
  const code = htmlCode(pasted.plain);
  return code && Promise.resolve(code);
}

function paperDesign(html: string): RecognizedDesign {
  const design = { format: paperFormat, text: html };
  try {
    const copied = parsePaperClipboard(html);
    // A hidden layer does not come in.
    const first = copied.topLevelNodeIds
      .map((id) => copied.nodes[id])
      .find((node) => node?.isVisible);
    return {
      ...design,
      name: (first && paperLayerName(copied, first)) || 'Paper design',
      size: {
        width: pixels(first?.styles.width) ?? PAGE.width,
        height: pixels(first?.styles.height) ?? PAGE.height,
      },
    };
  } catch {
    // Importing it says what is wrong.
    return { ...design, name: 'Paper design', size: PAGE };
  }
}

function pixels(value: unknown): number | null {
  const size = /^(\d+(?:\.\d+)?)(?:px)?$/.exec(String(value))?.[1];
  return size && Number(size) > 0 ? Number(size) : null;
}

/** HTML written as code: words of a web page, SVG and React code are left to others. */
function htmlCode(plain: string): RecognizedDesign | null {
  const text = plain.trim().replace(/^(?:<!--[\s\S]*?-->\s*)+/, '');
  const tag = /^<(!doctype(?=\s+html)|[a-z][\w-]*)(?=[\s/>])/i.exec(text)?.[1];
  if (!tag || !text.endsWith('>')) return null;
  const isPage = /^(?:!doctype|html|head|body)$/i.test(tag);
  if (!isPage && !isHtmlTag(tag)) return null;
  if (isComponentCode(text)) return null;
  const { body, title } = new DOMParser().parseFromString(text, 'text/html');
  if (!body.querySelector(`:not(${UNSEEN_HTML})`)) return null;
  return {
    format: isPage ? plainHtmlFormat : htmlFragmentFormat,
    text,
    name: title.trim() || 'HTML',
    size: isPage ? PAGE : { width: 400, height: 300 },
  };
}

/**
 * React code, and its like: a component's tag, or a value in braces where HTML quotes it. What a
 * page's own scripts and styles say does not count.
 */
function isComponentCode(text: string): boolean {
  for (const [, , name, attributes] of text.matchAll(
    /<(script|style)\b[\s\S]*?<\/\1\s*>|<!--[\s\S]*?-->|<([a-z][\w:.-]*)((?:"[^"]*"|'[^']*'|[^"'<>])*)/gi,
  )) {
    if (!name) continue;
    if (/^[A-Z][a-z]/.test(name)) return true;
    const unquoted = attributes!.replace(/"[^"]*"|'[^']*'/g, '""');
    if (/=\s*\{|\sclassName=/.test(unquoted)) return true;
  }
  return false;
}

const isHtmlTag = (tag: string) =>
  !(document.createElement(tag) instanceof HTMLUnknownElement);
