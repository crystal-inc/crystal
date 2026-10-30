import { ident, parse, tokenize, tokenTypes } from 'css-tree';

// css-tree 3 exposes its tokenizer; the repository's current @types/css-tree 2
// declares the parser/decoders but omits these public tokenizer exports.
declare module 'css-tree' {
  export function tokenize(
    source: string,
    onToken: (type: number, start: number, end: number) => void,
  ): void;
  export const tokenTypes: Readonly<{
    AtKeyword: number;
    WhiteSpace: number;
    Comment: number;
    CDO: number;
    CDC: number;
    Function: number;
    LeftParenthesis: number;
    RightParenthesis: number;
    LeftSquareBracket: number;
    RightSquareBracket: number;
    LeftCurlyBracket: number;
    Semicolon: number;
  }>;
}

/**
 * Decoded relative URLs from the initial, top-level @import section. The caller
 * owns the input byte cap, URL resolution and admission of already observed
 * resources. Conditional suffixes are parsed but never evaluated here.
 */
export function extractCssImportUrls(css: string, maxImports = 64): string[] {
  const limit = Number.isFinite(maxImports)
    ? Math.max(0, Math.floor(maxImports))
    : 0;
  if (!limit) return [];
  const urls: string[] = [];
  const stop = Symbol('import section complete');
  let name = '',
    nameEnd = 0,
    depth = 0,
    firstToken = true;
  let firstFunction: { start: number; end: number; name: string } | undefined;
  let unmatchedClose: number | undefined;
  const finish = (end: number) => {
    let prelude = css.slice(nameEnd, end);
    if (firstFunction?.name === 'url') {
      const at = firstFunction.start - nameEnd;
      prelude =
        prelude.slice(0, at) +
        'url(' +
        prelude.slice(firstFunction.end - nameEnd);
    }
    try {
      // Normalizing the decoded at-keyword also handles escaped @import names.
      let rule = parse(`@${name}${prelude}`, { context: 'atrule' });
      // Native import parsing retains its URL when a stray closing delimiter
      // makes only the media suffix invalid. css-tree represents that prelude
      // as Raw; validate the preceding import prefix with the same parser.
      if (
        name === 'import' &&
        rule.type === 'Atrule' &&
        rule.prelude?.type === 'Raw' &&
        unmatchedClose !== undefined
      )
        rule = parse(`@import${css.slice(nameEnd, unmatchedClose)}`, {
          context: 'atrule',
        });
      if (rule.type !== 'Atrule' || rule.block) throw stop;
      if (name === 'import' && rule.prelude?.type === 'AtrulePrelude') {
        const href = rule.prelude.children.first;
        if (href?.type === 'String' || href?.type === 'Url')
          urls.push(href.value);
      }
    } catch (error) {
      if (error === stop) throw error;
    }
    name = '';
    depth = 0;
    firstToken = true;
    firstFunction = undefined;
    unmatchedClose = undefined;
    if (urls.length >= limit) throw stop;
  };
  try {
    tokenize(css, (type, start, end) => {
      if (type === tokenTypes.WhiteSpace || type === tokenTypes.Comment) return;
      if (!name) {
        if (type === tokenTypes.CDO || type === tokenTypes.CDC) return;
        if (type !== tokenTypes.AtKeyword) throw stop;
        name = ident.decode(css.slice(start + 1, end)).toLowerCase();
        if (!['charset', 'layer', 'import'].includes(name)) throw stop;
        // Native parsers allow layer-order statements before the import section,
        // but a layer statement after an import closes that section.
        if (name === 'layer' && urls.length) throw stop;
        nameEnd = end;
        return;
      }
      if (firstToken) {
        firstToken = false;
        if (type === tokenTypes.Function)
          firstFunction = {
            start,
            end,
            name: ident.decode(css.slice(start, end - 1)).toLowerCase(),
          };
      }
      if (type === tokenTypes.LeftCurlyBracket) throw stop;
      if (type === tokenTypes.Semicolon && depth === 0) {
        finish(end);
        return;
      }
      if (
        type === tokenTypes.Function ||
        type === tokenTypes.LeftParenthesis ||
        type === tokenTypes.LeftSquareBracket
      )
        depth++;
      if (
        type === tokenTypes.RightParenthesis ||
        type === tokenTypes.RightSquareBracket
      ) {
        if (depth === 0) unmatchedClose ??= start;
        depth = Math.max(0, depth - 1);
      }
    });
    if (name) finish(css.length);
  } catch (error) {
    if (error !== stop) return urls;
  }
  return urls;
}
