import type { WebNode, WebSourceScreen } from '@repo/code-link/source-web';
import type { SourceImage } from './sourceImages';

// This is the editor's layout surface. Its document is constant and never navigates to project content.
const SHELL =
  "<!doctype html><html><head><meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; img-src data:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'\"></head><body></body></html>";
const TAGS = new Set(
  'a abbr address article aside b bdi bdo blockquote br button caption cite code col colgroup data dd del details dfn div dl dt em fieldset figcaption figure footer form h1 h2 h3 h4 h5 h6 header hgroup hr i img input ins kbd label legend li main mark menu meter nav ol optgroup option output p pre progress q rp rt ruby s samp section select small span strong sub summary sup table tbody td textarea tfoot th thead time tr u ul var wbr'.split(
    ' ',
  ),
);
const ATTR =
  /^(?:class|id|style|role|alt|title|width|height|hidden|dir|lang|type|value|placeholder|disabled|checked|selected|multiple|open|colspan|rowspan|start|reversed|size|rows|cols|max|min|aria-[\w-]+|data-[\w-]+)$/i;
const SVG_NS = 'http://www.w3.org/2000/svg';
const SVG_TAGS = new Set(
  'svg g defs symbol path rect circle ellipse line polyline polygon text tspan linearGradient radialGradient stop clipPath mask title desc use'.split(
    ' ',
  ),
);
const SVG_ATTR =
  /^(?:viewBox|preserveAspectRatio|d|points|x|y|dx|dy|x1|x2|y1|y2|cx|cy|r|rx|ry|fx|fy|offset|fill|stroke|stroke-width|stroke-linecap|stroke-linejoin|fill-rule|clip-rule|clip-path|mask|transform|gradientUnits|gradientTransform|opacity|fill-opacity|stroke-opacity|stop-color|stop-opacity)$/;

export async function withSourceLayout<T>(
  body: (doc: Document) => Promise<T>,
): Promise<T> {
  const frame = document.createElement('iframe');
  frame.setAttribute('aria-hidden', 'true');
  frame.setAttribute('sandbox', 'allow-same-origin');
  frame.tabIndex = -1;
  frame.style.cssText =
    'position:fixed;left:-20000px;top:0;width:1440px;height:900px;border:0;opacity:0;pointer-events:none;';
  try {
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(
        () =>
          reject(
            new Error(
              'Crystal could not initialize the source layout surface.',
            ),
          ),
        10000,
      );
      frame.onload = () => {
        clearTimeout(timer);
        resolve();
      };
      frame.srcdoc = SHELL;
      document.body.append(frame);
    });
    const doc = frame.contentDocument;
    if (
      !doc?.body ||
      !doc.querySelector('meta[http-equiv="Content-Security-Policy"]')
    )
      throw new Error('The source layout surface is unavailable.');
    return await body(doc);
  } finally {
    frame.remove();
  }
}

export function mountSourceScreen(
  doc: Document,
  screen: WebSourceScreen,
  images: ReadonlyMap<WebNode, SourceImage>,
  issue: (msg: string) => void,
) {
  const refs = new Map<Node, WebNode>();
  // Replacing the body resets attributes, classes and author rules from the previous screen.
  const body = doc.createElement('body');
  doc.body.replaceWith(body);
  for (const attr of Array.from(doc.documentElement.attributes))
    doc.documentElement.removeAttribute(attr.name);
  for (const old of doc.head.querySelectorAll('style')) old.remove();
  const style = doc.createElement('style');
  style.textContent =
    screen.styles.join('\n') +
    '\n*,*::before,*::after{animation:none!important;transition:none!important}';
  doc.head.append(style);
  function append(value: WebNode, parent: Node) {
    const tag = value.tag.toLowerCase();
    if (tag === '#text') {
      const text = doc.createTextNode(value.text ?? '');
      parent.appendChild(text);
      refs.set(text, value);
      return;
    }
    if (
      [
        'script',
        'style',
        'link',
        'meta',
        'base',
        'head',
        'template',
        'noscript',
        'source',
        'track',
      ].includes(tag)
    )
      return;
    const original =
      tag === 'html' ? doc.documentElement : tag === 'body' ? body : null;
    const svg =
      tag === 'svg' ||
      (parent.nodeType === 1 && (parent as Element).namespaceURI === SVG_NS);
    if (svg && !SVG_TAGS.has(value.tag)) {
      issue(value.source.file + ': Unsupported SVG element: ' + tag);
      return;
    }
    const element =
      original ??
      (svg
        ? doc.createElementNS(SVG_NS, value.tag)
        : doc.createElement(TAGS.has(tag) ? tag : 'div'));
    if (!svg && !original && !TAGS.has(tag))
      issue(value.source.file + ': Element represented as a frame: ' + tag);
    for (const [key, content] of Object.entries(value.attrs ?? {})) {
      const attr =
        svg && /^(?:stroke|fill|stop|clip)[A-Z]/.test(key)
          ? key.replace(/[A-Z]/g, (letter) => '-' + letter.toLowerCase())
          : key;
      if (
        ATTR.test(attr) ||
        (svg &&
          (SVG_ATTR.test(attr) || (attr === 'href' && content.startsWith('#'))))
      )
        element.setAttribute(attr, content);
    }
    if (!original) parent.appendChild(element);
    refs.set(element, value);
    if (value.text)
      append({ tag: '#text', text: value.text, source: value.source }, element);
    for (const child of value.children ?? [])
      append(child, original === doc.documentElement ? body : element);
    if (tag === 'img') {
      const image = images.get(value);
      if (image) (element as HTMLImageElement).src = image.src;
      else
        issue(
          value.source.file +
            ': Image pixels are unavailable in the source import.',
        );
    }
  }
  for (const node of screen.nodes) append(node, body);
  return refs;
}
