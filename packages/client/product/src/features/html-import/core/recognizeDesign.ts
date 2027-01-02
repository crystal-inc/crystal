import type {
  DesignLead,
  PastedDesign,
} from '@/features/import-jobs/core/pastedDesign';
import { drawPaperShaders } from '../paper/drawPaperShaders';
import {
  paperLayerName,
  parsePaperClipboard,
  readPaperClipboard,
  type PaperClipboard,
} from '../paper/paperClipboard';
import {
  htmlFragment,
  htmlPage,
  UNSEEN_HTML,
  type HtmlDesign,
} from './htmlDesign';

const PAGE = { width: 1440, height: 900 };

/**
 * The design in a paste, or null when it is anything else. Ask while the paste event is handled
 * (`readPaperClipboard`).
 */
export function recognizeDesign(pasted: {
  readonly html: string;
  readonly plain: string;
}): Promise<PastedDesign | null> | null {
  const paper = readPaperClipboard(pasted);
  if (paper !== null)
    return Promise.resolve(paper).then((html) =>
      html ? paperDesign(html) : null,
    );
  const code = htmlCode(pasted.plain);
  return code && Promise.resolve(code);
}

/** A design that becomes HTML (`read`) only once it is converted. */
const pastedDesign = (
  source: PastedDesign['source'],
  lead: DesignLead,
  read: (signal: AbortSignal) => HtmlDesign | Promise<HtmlDesign>,
): PastedDesign => ({
  source,
  ...lead,
  async convert(signal) {
    const { convertDesign } = await import('./importHtmlDesign');
    const design = await read(signal);
    signal.throwIfAborted();
    return convertDesign(design, lead.name, signal);
  },
});

function paperDesign(html: string): PastedDesign {
  let copied: PaperClipboard;
  try {
    copied = parsePaperClipboard(html);
  } catch (error) {
    // Importing it says what is wrong.
    return pastedDesign('paper', { name: 'Paper design', size: PAGE }, () => {
      throw error;
    });
  }
  // A hidden layer does not come in.
  const first = copied.topLevelNodeIds
    .map((id) => copied.nodes[id])
    .find((node) => node?.isVisible);
  return pastedDesign(
    'paper',
    {
      name: (first && paperLayerName(copied, first)) || 'Paper design',
      size: {
        width: pixels(first?.styles.width) ?? PAGE.width,
        height: pixels(first?.styles.height) ?? PAGE.height,
      },
    },
    async (signal) => {
      const { paperClipboardToHtml } =
        await import('../paper/paperClipboardToHtml');
      return drawPaperShaders(
        html,
        (drawShader) => paperClipboardToHtml(copied, drawShader),
        signal,
      );
    },
  );
}

function pixels(value: unknown): number | null {
  const size = /^(\d+(?:\.\d+)?)(?:px)?$/.exec(String(value))?.[1];
  return size && Number(size) > 0 ? Number(size) : null;
}

/** HTML written as code: words of a web page, SVG and React code are left to others. */
function htmlCode(plain: string): PastedDesign | null {
  const text = plain.trim().replace(/^(?:<!--[\s\S]*?-->\s*)+/, '');
  const tag = /^<(!doctype(?=\s+html)|[a-z][\w-]*)(?=[\s/>])/i.exec(text)?.[1];
  if (!tag || !text.endsWith('>')) return null;
  const isPage = /^(?:!doctype|html|head|body)$/i.test(tag);
  if (!isPage && !isHtmlTag(tag)) return null;
  if (isComponentCode(text)) return null;
  const { body, title } = new DOMParser().parseFromString(text, 'text/html');
  if (!body.querySelector(`:not(${UNSEEN_HTML})`)) return null;
  return pastedDesign(
    'html',
    {
      name: title.trim() || 'HTML',
      size: isPage ? PAGE : { width: 400, height: 300 },
    },
    () => (isPage ? htmlPage(text) : htmlFragment(text)),
  );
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
