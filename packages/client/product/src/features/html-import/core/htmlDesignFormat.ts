import type { ImportSource } from '@repo/api-contracts';
import type { ImportWarning } from '@repo/engine/import';
import type { AtomicTokenType } from '@repo/engine/tokens';
import type { ProgramDefinition } from '@repo/paint';

/** A shader the HTML cannot hold, converted to a program for one layer. */
export interface HtmlDesignProgram {
  /** The layer's own name. */
  readonly name: string;
  readonly definition: ProgramDefinition;
}

export interface HtmlDesignToken {
  readonly path: string;
  readonly type: AtomicTokenType;
  readonly source: string;
}

/** The design's tokens, which its CSS uses as custom properties. */
export interface HtmlDesignTokens {
  /** The name of the set they come in. */
  readonly set: string;
  /** By custom property (`--color-ink`); one token may stand under several. */
  readonly values: ReadonlyMap<string, HtmlDesignToken>;
  /**
   * The elements that use them, by their `aria-label` (`tokens-<uuid>`): the layer's own name,
   * and the styles that name a token, inherited text styles included.
   */
  readonly layers: ReadonlyMap<
    string,
    {
      readonly name: string;
      readonly style: Readonly<Record<string, string>>;
    }
  >;
}

/** A design as HTML the capture can measure. */
export interface HtmlDesign {
  /** A document or a fragment, with its styles in it. */
  readonly html: string;
  /** The one element that is the design; absent, the whole page is. */
  readonly rootSelector?: string;
  /** That element only holds several designs where they stood; it is no layer itself. */
  readonly stage?: true;
  /**
   * Shaders, by the `aria-label` of the element each one draws: a name nothing else can have.
   * A fill takes the place of the element's top background, a gradient; an effect works on what
   * the element shows.
   */
  readonly programs?: ReadonlyMap<string, HtmlDesignProgram>;
  readonly tokens?: HtmlDesignTokens;
  /** What the format's own reading had to drop or replace. */
  readonly warnings: readonly ImportWarning[];
}

/**
 * A tool whose designs are HTML, or nearly. This is all a tool brings: everything after `read`
 * (measuring, layout, text, images, landing in a file) is shared by every format.
 */
export interface HtmlDesignFormat {
  readonly source: ImportSource;
  /** Turns the tool's own text into HTML; never runs any of it. Throws `HtmlImportError`. */
  read(text: string): Promise<HtmlDesign>;
}

/** HTML itself: nothing to translate. */
export const plainHtmlFormat: HtmlDesignFormat = {
  source: 'html',
  read: async (html) => ({ html, warnings: [] }),
};

/** What a page holds without showing. */
export const UNSEEN_HTML =
  ':is(script, style, link, meta, title, template, base)';

/** A style of the page itself that paints it. */
const PAINTS_PAGE =
  /(?:^|[\s,}])(?:html|body|:root)\s*(?:,[^{}]*)?\{[^{}]*\bbackground/i;

/**
 * A piece of a page: its one element is the design, or the body where there are several or the
 * piece paints it, so the styles written for either still hold.
 */
export const htmlFragmentFormat: HtmlDesignFormat = {
  source: 'html',
  read: async (html) => {
    const { head, body } = new DOMParser().parseFromString(html, 'text/html');
    const shown = body.querySelectorAll(`:scope > :not(${UNSEEN_HTML})`);
    const isLone =
      shown.length === 1 &&
      [...body.childNodes].every(
        (node) => node.nodeType !== Node.TEXT_NODE || !node.nodeValue?.trim(),
      );
    const isPainted = [
      ...head.querySelectorAll('style'),
      ...body.querySelectorAll('style'),
    ].some(({ textContent }) => PAINTS_PAGE.test(textContent ?? ''));
    return {
      // The body holds the margins of what is in it, unless the piece lays it out otherwise.
      html: `<style>:where(body){display:flow-root}</style>${head.innerHTML}<style>body{margin:0}</style>${body.innerHTML}`,
      rootSelector:
        isLone && !isPainted ? `body > :not(${UNSEEN_HTML})` : 'body',
      warnings: [],
    };
  },
};
