import { tsPlugin } from '@sveltejs/acorn-typescript';
import { Parser } from 'acorn';
import { HtmlImportError } from '../HtmlImportError';

/** The parts of a syntax node read here (acorn's own types leave JSX and TypeScript out). */
export interface Syntax {
  readonly type: string;
  readonly [key: string]: unknown;
}

const TsxParser = Parser.extend(tsPlugin({ jsx: true }));

/** Parses a module of React code, or JSX on its own. */
export function parseReactCode(code: string): Syntax {
  const options = {
    ecmaVersion: 'latest',
    sourceType: 'module',
    // The TypeScript parser reads positions of every node.
    locations: true,
  } as const;
  try {
    return TsxParser.parse(code, options) as unknown as Syntax;
  } catch (error) {
    // Several frames copied together are siblings, which only a fragment may hold.
    try {
      return TsxParser.parse(`<>${code}</>`, options) as unknown as Syntax;
    } catch {
      throw new HtmlImportError('paper-unreadable', String(error), {
        cause: error,
      });
    }
  }
}
