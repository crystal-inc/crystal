/**
 * One frame of a Paper file, as the code Paper writes for it with its components drawn out
 * (`designConnections.paper.frame`). The file's tokens stand beside it, by name and CSS value.
 */
import type { HtmlDesign, HtmlDesignToken } from '../core/htmlDesignFormat';
import { Component, evaluateModule, JsxElement } from './evaluateJsx';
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

const MAX_TOKEN_TEXT = 10_000;

/** A value with the tokens it names in place; one that names itself never ends, so not for long. */
function resolved(value: string, sources: ReadonlyMap<string, string>): string {
  let text = value.slice(0, MAX_TOKEN_TEXT);
  for (let depth = 0; depth < 10 && text.includes('var('); depth += 1)
    text = text
      .replace(/var\(\s*(--[\w-]+)\s*\)/g, (name, id) =>
        (sources.get(id) ?? name).slice(0, MAX_TOKEN_TEXT),
      )
      .slice(0, MAX_TOKEN_TEXT);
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
  frame: Readonly<{ width: number | null; height: number | null }>,
): unknown {
  if (!(value instanceof JsxElement)) return value;
  const { type } = value;
  // The size belongs to the element a component draws.
  if (type instanceof Component)
    return new JsxElement(
      new Component((args) => withSize(type.invoke(args), frame), type.name),
      value.name,
      value.props,
    );
  const { width, height } = frame;
  const style =
    typeof value.props.style === 'object' && value.props.style !== null
      ? (value.props.style as Record<string, unknown>)
      : {};
  return new JsxElement(type, value.name, {
    ...value.props,
    style: {
      width: width ?? 'max-content',
      ...(height === null ? {} : { height }),
      ...style,
    },
  });
}
