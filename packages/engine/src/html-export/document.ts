import type { ResponsiveDocument } from './responsiveModel';
import { RESPONSIVE_HTML_RUNTIME } from './responsiveRuntime.generated';
import { escapeHtml } from './format';

/** One exported page: its root occurrence, its `<main>` and optional layout model. */
export interface HtmlPageParts {
  /** Occurrence key of the page root. */
  readonly rootKey: string;
  /** Inline style of `<main>`. */
  readonly mainStyle: string;
  /** Exactly the markup between `<main …>` and `</main>`. */
  readonly bodyHtml: string;
  /** Null unless the page is responsive with one root. */
  readonly model: ResponsiveDocument | null;
  readonly hidden: boolean;
}

/** Every independently built piece of an exported HTML document. */
export interface HtmlDocumentParts {
  readonly title: string;
  readonly fontCss: string;
  readonly lookCss: string;
  readonly behaviorCss: string | null;
  /** Escaped JSON text. */
  readonly behaviorManifest: string | null;
  readonly pages: readonly HtmlPageParts[];
  /** Emit the runtime script. */
  readonly runtime: boolean;
}

export const BASE_HTML_CSS =
  '*{box-sizing:border-box}html,body{margin:0;padding:0}body{background:transparent}main{position:relative;isolation:isolate}.crystal-node{position:absolute;left:0;top:0;transform-origin:0 0}.crystal-paint{position:absolute;inset:0;width:100%;height:100%;pointer-events:none}.crystal-children{position:absolute;inset:0;pointer-events:none}.crystal-node,.crystal-text{pointer-events:auto}.crystal-text{position:absolute;inset:0;display:flex;flex-direction:column;font-size:16px;line-height:normal;color:#000;font-optical-sizing:none}.crystal-text p{margin:0}.crystal-text ul,.crystal-text ol{margin:0;padding-left:1.5em}.crystal-text a{color:inherit;text-decoration:none}.crystal-body,.crystal-variant{position:absolute;inset:0;width:100%;height:100%}';

export function documentCsp(scripts: boolean): string {
  return `default-src 'none'; img-src data:; font-src data:; style-src 'unsafe-inline'${scripts ? "; script-src 'unsafe-inline'" : ''}; base-uri 'none'; form-action 'none'`;
}

/** Script-safe JSON: no `</script>` and no line terminators JavaScript rejects. */
function scriptJson(value: unknown): string {
  return JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

export function assembleHtmlDocument(parts: HtmlDocumentParts): string {
  const scripts = parts.runtime || parts.behaviorManifest !== null;
  const out: string[] = [
    `<!doctype html>\n<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="generator" content="Crystal"><meta http-equiv="Content-Security-Policy" content="${documentCsp(scripts)}"><title>${escapeHtml(parts.title)}</title><style>${BASE_HTML_CSS}${parts.fontCss}</style><style data-crystal-look>${parts.lookCss}</style>`,
  ];
  if (parts.behaviorCss !== null)
    out.push(`<style data-crystal-behavior>${parts.behaviorCss}</style>`);
  out.push('</head><body>');
  for (const page of parts.pages)
    out.push(
      `<main data-crystal-root="${escapeHtml(page.rootKey)}" style="${page.mainStyle}"${page.hidden ? ' hidden' : ''}>${page.bodyHtml}</main>`,
    );
  parts.pages.forEach((page, index) => {
    if (!page.model) return;
    const target =
      index === 0
        ? 'id="crystal-layout"'
        : `data-crystal-layout-root="${escapeHtml(page.rootKey)}"`;
    out.push(
      `<script type="application/json" ${target}>${scriptJson(page.model)}</script>`,
    );
  });
  if (parts.behaviorManifest !== null)
    out.push(
      `<script type="application/json" id="crystal-behavior">${parts.behaviorManifest}</script>`,
    );
  if (parts.runtime) out.push(`<script>${RESPONSIVE_HTML_RUNTIME}</script>`);
  out.push('</body></html>');
  return out.join('');
}
