/**
 * One frame of a Paper file, as the code Paper writes for it with its components drawn out
 * (`designConnections.paper.frame`). The file's tokens stand beside it, by name and CSS value.
 */
import type { HtmlDesign, HtmlDesignToken } from '../core/htmlDesignFormat';
import { evaluateModule, JsxElement } from './evaluateJsx';
import { jsxToHtml, type DrawShader } from './jsxToHtml';
import { paperToken } from './paperToken';
import { parseReactCode } from './parseReactCode';

export interface PaperFileToken {
  /** The custom property the code uses: `--color-ink`. */
  readonly name: string;
  readonly type: string;
  readonly value: string;
}

export interface PaperFileTokens {
  /** `:root` with every value. */
  readonly css: string;
  readonly values: ReadonlyMap<string, HtmlDesignToken>;
}

/** The tokens every frame of a file shares, as one set. */
export function paperFileTokens(
  tokens: readonly PaperFileToken[],
): PaperFileTokens {
  const known = tokens.filter(({ name }) => /^--[\w-]+$/.test(name));
  const sources = new Map(known.map(({ name, value }) => [name, value]));
  const paths = new Set<string>();
  return {
    css: known.length
      ? `:root{${known
          .map(({ name, value }) => `${name}:${value.replace(/[;{}<]/g, '')}`)
          .join(';')}}`
      : '',
    values: new Map(
      known.flatMap(({ name, type, value }) => {
        const token = paperToken(
          name.slice(2),
          type,
          resolved(value, sources),
          paths,
        );
        return token ? [[name, token] as const] : [];
      }),
    ),
  };
}

/** A value with the tokens it names in place; one that names itself never ends, so not for long. */
function resolved(value: string, sources: ReadonlyMap<string, string>): string {
  let text = value;
  for (let depth = 0; depth < 10 && text.includes('var('); depth += 1)
    text = text
      .replace(
        /var\(\s*(--[\w-]+)\s*\)/g,
        (name, id) => sources.get(id) ?? name,
      )
      .slice(0, 10_000);
  return text;
}

export function paperFrameToHtml(
  frame: Readonly<{
    jsx: string;
    width: number | null;
    height: number | null;
  }>,
  tokens: PaperFileTokens,
  drawShader?: DrawShader,
): HtmlDesign {
  const program = parseReactCode(frame.jsx);
  return jsxToHtml(
    (budget) =>
      evaluateModule(program, budget).map((value) => withSize(value, frame)),
    {
      css: tokens.css,
      tokens: { set: 'Paper', values: tokens.values },
      drawShader,
    },
  );
}

/** Paper leaves out a size the frame takes from its canvas; a page would stretch it instead. */
function withSize(
  value: unknown,
  { width, height }: Readonly<{ width: number | null; height: number | null }>,
): unknown {
  if (!(value instanceof JsxElement) || typeof value.type !== 'string')
    return value;
  const style =
    typeof value.props.style === 'object' && value.props.style !== null
      ? (value.props.style as Record<string, unknown>)
      : {};
  return new JsxElement(value.type, value.name, {
    ...value.props,
    style: {
      width: width ?? 'max-content',
      ...(height === null ? {} : { height }),
      ...style,
    },
  });
}
