import {
  fitPickedPath,
  MAX_PICKED_PATH,
  type PickedElement,
} from '../bridge/protocol';

/** Page-authored strings are bounded before they leave the page. */
const MAX_NAME = 80;
const MAX_TAG = 32;
/** What the native toolbar shows for a picked element. */
export function describeElement(el: Element): PickedElement {
  const r = el.getBoundingClientRect();
  const tag = el.tagName.toLowerCase().slice(0, MAX_TAG);
  const label =
    el.getAttribute('aria-label') ||
    boundedText(el, 40).slice(0, 40) ||
    el.id ||
    tag;
  return {
    name: label.slice(0, MAX_NAME),
    tag,
    path: fitPickedPath(pathParts(el), MAX_PICKED_PATH),
    rect: { x: r.x, y: r.y, width: r.width, height: r.height },
  };
}

function pathParts(el: Element): string[] {
  const parts: string[] = [];
  for (
    let node: Element | null = el;
    node && node !== document.body && parts.length < 6;
    node = node.parentElement
  ) {
    const tag = node.tagName.toLowerCase();
    const siblings = node.parentElement
      ? [...node.parentElement.children].filter(
          (c) => c.tagName === node!.tagName,
        )
      : [];
    parts.unshift(
      siblings.length > 1
        ? `${tag}:nth-of-type(${siblings.indexOf(node) + 1})`
        : tag,
    );
  }
  return parts;
}

/** Longest quoted page text the overlay label carries, in characters. */
const MAX_HINT_TEXT = 28;
/** A container this share of the viewport wide (or wider) reads as a whole section. */
const WIDE_SHARE = 0.9;

const SECTION_NAMES: Readonly<Record<string, string>> = {
  section: 'section',
  header: 'header',
  footer: 'footer',
  nav: 'navigation',
  main: 'main content',
  article: 'article',
  aside: 'sidebar',
  form: 'form',
};
const MEDIA_NAMES: Readonly<Record<string, string>> = {
  img: 'image',
  picture: 'image',
  video: 'video',
  canvas: 'canvas',
  iframe: 'embedded page',
};
/** Inline formatting that does not stop an element from reading as plain text. */
const INLINE_TEXT = new Set([
  'b',
  'i',
  'em',
  'strong',
  'u',
  's',
  'small',
  'span',
  'a',
  'br',
  'code',
  'mark',
  'sub',
  'sup',
  'abbr',
  'time',
]);

/**
 * What the picked element IS, in words a designer would use — "image", "whole section",
 * `button "Get started"` — without its tag or size. Empty when nothing better than the tag
 * can be said. Reads the element's own attributes, text and (for a bare leaf) its computed
 * background, never its layout.
 */
export function elementHint(
  el: Element,
  viewportWidth: number,
  width: number,
): string {
  const tag = el.tagName.toLowerCase();
  if (tag === 'body' || tag === 'html') return 'whole page';
  const media = MEDIA_NAMES[tag];
  if (media)
    return withQuote(media, el.getAttribute('alt') ?? el.getAttribute('title'));
  if (tag === 'svg') return width <= 64 ? 'icon' : 'vector graphic';
  const role = el.getAttribute('role');
  if (
    tag === 'button' ||
    role === 'button' ||
    (tag === 'input' &&
      /^(button|submit|reset)$/i.test(el.getAttribute('type') ?? ''))
  )
    return withQuote(
      'button',
      ownText(el) || el.getAttribute('value') || el.getAttribute('aria-label'),
    );
  if (tag === 'a')
    return withQuote('link', ownText(el) || el.getAttribute('aria-label'));
  if (tag === 'input' || tag === 'textarea' || tag === 'select')
    return withQuote(
      'input field',
      el.getAttribute('placeholder') ?? el.getAttribute('aria-label'),
    );
  if (/^h[1-6]$/.test(tag)) return withQuote('heading', ownText(el));

  const children = el.children.length;
  const section = SECTION_NAMES[tag];
  const wide = viewportWidth > 0 && width >= viewportWidth * WIDE_SHARE;
  if (children > 0 && wide) return `whole ${section ?? 'section'}`;
  if (section) return section;
  const text = ownText(el);
  if (
    text &&
    [...el.children].every((c) => INLINE_TEXT.has(c.tagName.toLowerCase()))
  )
    return withQuote('text', text);
  if (children > 0) return `group of ${children}`;
  if (/url\(/.test(getComputedStyle(el).backgroundImage))
    return 'background image';
  return '';
}

function ownText(el: Element): string {
  return boundedText(el, MAX_HINT_TEXT + 1);
}

/** Elements whose text is not page copy. */
const NOT_COPY = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE']);

/**
 * The element's text, whitespace collapsed and trimmed, read only until `max` characters are
 * known. A picked element can be a whole page section: `innerText` would lay it out and
 * `textContent` would flatten all of it, on every hover, for a label that shows a few words.
 * This walks text nodes and stops early. Unlike `innerText` it does not know what CSS hides;
 * script and style bodies are skipped.
 */
function boundedText(el: Element, max: number): string {
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT, {
    acceptNode: (node) => {
      for (
        let parent = node.parentElement;
        parent && parent !== el;
        parent = parent.parentElement
      )
        if (NOT_COPY.has(parent.tagName)) return NodeFilter.FILTER_REJECT;
      return NodeFilter.FILTER_ACCEPT;
    },
  });
  let text = '';
  for (
    let node = walker.nextNode();
    node && text.length <= max;
    node = walker.nextNode()
  )
    text += (node as Text).data.replace(/\s+/g, ' ');
  return text.replace(/\s+/g, ' ').trim().slice(0, max);
}

function withQuote(kind: string, text: string | null | undefined): string {
  const t = text?.trim().replace(/\s+/g, ' ');
  if (!t) return kind;
  const cut =
    t.length > MAX_HINT_TEXT
      ? `${t.slice(0, MAX_HINT_TEXT - 1).trimEnd()}…`
      : t;
  return `${kind} “${cut}”`;
}

/**
 * The overlay label for a targeted element: tag, what it is, and its size —
 * `img · image “Team photo” · 320×200`, `section · whole section · 1280×720`.
 * The kind is dropped where it only repeats the tag (`button “Go” · 80×32`).
 */
export function targetLabel(
  el: Element,
  hint: string,
  width: number,
  height: number,
): string {
  const tag = el.tagName.toLowerCase().slice(0, MAX_TAG);
  const size = `${Math.round(width)}×${Math.round(height)}`;
  if (!hint) return `${tag} · ${size}`;
  const head = hint.startsWith(`${tag} `)
    ? hint.slice(tag.length + 1)
    : hint === tag
      ? ''
      : hint;
  return head ? `${tag} · ${head} · ${size}` : `${tag} · ${size}`;
}
