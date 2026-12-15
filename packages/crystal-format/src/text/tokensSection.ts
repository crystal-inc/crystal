import {
  TOKEN_DOMAIN,
  type TokenType,
  type TokenValue,
} from '@repo/engine/tokens';
import { canonicalString } from '../model/canonical';
import type {
  CrystalThemeGroup,
  CrystalToken,
  CrystalTokenSet,
} from '../model/types';
import { inertJson, printAttrValue, type TextDialect } from './values';
import {
  NESTED_RULE,
  printCompositeToken,
  readBoxShadow,
  readTypographyRule,
  ruleEnd,
} from './agentDialect/compositeTokens';

/** Every Token type the engine's registry defines: derived, never hand-maintained. */
const TOKEN_TYPES: ReadonlySet<string> = new Set<TokenType>(
  TOKEN_DOMAIN.types.map((summary) => summary.type),
);

const LINE = /^(.+?):\s*([A-Za-z]+)\s*=\s*(.*)$/;
const DESCRIPTION = /\s--\s("(?:[^"\\]|\\.)*")$/;

export function printTokenLine(token: CrystalToken): string {
  const { type: _type, ...rest } = token.value as TokenValue & {
    source?: string;
    modifier?: unknown;
    parts?: unknown;
  };
  const onlySource =
    rest.source !== undefined &&
    rest.modifier === undefined &&
    rest.parts === undefined;
  const value = inertJson(
    onlySource ? JSON.stringify(rest.source) : canonicalString(rest),
  );
  const description =
    token.description === undefined
      ? ''
      : ` -- ${inertJson(JSON.stringify(token.description))}`;
  return `${token.path}: ${token.type} = ${value}${description}`;
}

export function parseTokenLine(
  line: string,
): { token: CrystalToken } | { error: string } {
  const match = LINE.exec(line.trim());
  if (!match)
    return {
      error: 'expected "<path>: <type> = <value>" (missing type or "=")',
    };
  const [, path, type, tail] = match as unknown as [
    string,
    string,
    string,
    string,
  ];
  if (!TOKEN_TYPES.has(type)) return { error: `unknown token type "${type}"` };
  let rest = tail;
  let description: string | undefined;
  const descriptionMatch = DESCRIPTION.exec(rest);
  if (descriptionMatch) {
    try {
      description = JSON.parse(descriptionMatch[1]!) as string;
    } catch {
      return { error: 'description must be a JSON string' };
    }
    rest = rest.slice(0, descriptionMatch.index);
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(rest.trim());
  } catch {
    return { error: `token value must be JSON: ${rest.trim().slice(0, 40)}` };
  }
  let value: TokenValue;
  if (typeof parsed === 'string')
    value = { type, source: parsed } as TokenValue;
  else if (
    parsed !== null &&
    typeof parsed === 'object' &&
    !Array.isArray(parsed)
  ) {
    const obj = parsed as Record<string, unknown>;
    const hasSource = 'source' in obj;
    const hasParts = 'parts' in obj;
    if ((hasSource && hasParts) || (!hasSource && !hasParts)) {
      return {
        error: 'token value must have exactly one of "source" or "parts"',
      };
    }
    value = { type, ...obj } as TokenValue;
  } else return { error: 'token value must be a JSON string or object' };
  const token: CrystalToken =
    description === undefined
      ? { path, type: type as TokenType, value }
      : { path, type: type as TokenType, value, description };
  return { token };
}

const IDENTIFIER = '[A-Za-z0-9_][A-Za-z0-9_-]*';
const BLOCK_HEADER = new RegExp(
  `^([A-Za-z]+)\\s+(${IDENTIFIER}(?:\\.${IDENTIFIER})*)\\s*\\{`,
);
const BLOCK_PATH = new RegExp(
  `^(${IDENTIFIER}(?:\\.${IDENTIFIER})*)\\.(${IDENTIFIER})$`,
);
const DECLARATION = new RegExp(`^(${IDENTIFIER})\\s*:\\s*`);

export interface TokenBodyResult {
  readonly tokens: readonly CrystalToken[];
  readonly errors: readonly {
    readonly offset: number;
    readonly message: string;
  }[];
}

/** Finds a declaration boundary without treating aliases, JSON or quoted semicolons as syntax. */
function declarationEnd(text: string, start: number): number {
  let depth = 0;
  let quoted = false;
  let escaped = false;
  for (let pos = start; pos < text.length; pos += 1) {
    const char = text[pos];
    if (quoted) {
      if (escaped) escaped = false;
      else if (char === '\\') escaped = true;
      else if (char === '"') quoted = false;
    } else if (char === '"') quoted = true;
    else if (char === '{' || char === '[' || char === '(') depth += 1;
    else if (char === '}' && depth === 0) return pos;
    else if (char === '}' || char === ']' || char === ')') depth -= 1;
    else if (char === ';' && depth === 0) return pos;
    else if (
      char === '\n' &&
      depth === 0 &&
      DECLARATION.test(text.slice(pos + 1).trimStart())
    )
      return pos;
  }
  return text.length;
}

function parseBlockValue(
  path: string,
  type: string,
  text: string,
): ReturnType<typeof parseTokenLine> {
  const description = DESCRIPTION.exec(text);
  const source = (description ? text.slice(0, description.index) : text).trim();
  if (source === '') return { error: 'token value must not be empty' };
  // Strings and rich values retain the legacy JSON representation. A braced alias
  // is an expression, while a JSON object is identified by its quoted member name.
  const json = source.startsWith('"') || /^\{\s*(?:"|\})/.test(source);
  const value = json ? source : JSON.stringify(source);
  return parseTokenLine(
    `${path}: ${type} = ${value}${description ? ` -- ${description[1]}` : ''}`,
  );
}

/**
 * Reads both typed-prefix blocks and legacy explicit lines in a Tokens body. The agent
 * dialect also reads composite Tokens in CSS (`compositeTokens.ts`): a typography Token as
 * a nested rule, an effect Token as a `box-shadow`.
 */
export function parseTokenBody(
  body: string,
  dialect: TextDialect = 'v1',
): TokenBodyResult {
  const tokens: CrystalToken[] = [];
  const errors: { offset: number; message: string }[] = [];
  let pos = 0;
  const skipSpace = (): void => {
    while (pos < body.length && /\s/.test(body[pos]!)) pos += 1;
  };
  while (pos < body.length) {
    skipSpace();
    if (pos >= body.length) break;
    const header = BLOCK_HEADER.exec(body.slice(pos));
    if (!header) {
      const start = pos;
      const end = body.indexOf('\n', start);
      pos = end === -1 ? body.length : end + 1;
      const parsed = parseTokenLine(
        body.slice(start, end === -1 ? body.length : end),
      );
      if ('error' in parsed)
        errors.push({ offset: start, message: parsed.error });
      else tokens.push(parsed.token);
      continue;
    }
    const blockStart = pos;
    const [, type, prefix] = header;
    const knownType = TOKEN_TYPES.has(type!);
    if (!knownType)
      errors.push({
        offset: blockStart,
        message: `unknown token type "${type}"`,
      });
    pos += header[0].length;
    let closed = false;
    while (pos < body.length) {
      skipSpace();
      if (body[pos] === '}') {
        pos += 1;
        closed = true;
        break;
      }
      if (pos >= body.length) break;
      const start = pos;
      const rule =
        dialect === 'agent' ? NESTED_RULE.exec(body.slice(start)) : null;
      if (rule) {
        const close = ruleEnd(body, start + rule[0].length);
        const read =
          type === 'typography'
            ? readTypographyRule(body.slice(start + rule[0].length, close))
            : { error: `a nested rule is a typography Token; got ${type}` };
        if ('error' in read)
          errors.push({ offset: start, message: read.error });
        else
          tokens.push({
            path: `${prefix}.${rule[1]}`,
            type: 'typography',
            value: { type: 'typography', parts: read.parts },
          } as CrystalToken);
        if (close >= body.length)
          errors.push({ offset: start, message: 'unclosed typography rule' });
        pos = close + 1;
        continue;
      }
      const declaration = DECLARATION.exec(body.slice(start));
      const valueStart = declaration ? start + declaration[0].length : start;
      const end = declarationEnd(body, valueStart);
      if (!declaration)
        errors.push({
          offset: start,
          message: 'expected "<name>: <value>;" inside token block',
        });
      else if (body[end] !== ';')
        errors.push({
          offset: start,
          message: 'token declaration must end with ";"',
        });
      else if (
        knownType &&
        dialect === 'agent' &&
        type === 'effect' &&
        readBoxShadow(body.slice(valueStart, end)) !== null
      ) {
        tokens.push({
          path: `${prefix}.${declaration[1]}`,
          type: 'effect',
          value: {
            type: 'effect',
            parts: readBoxShadow(body.slice(valueStart, end))!,
          },
        } as CrystalToken);
      } else if (knownType) {
        const parsed = parseBlockValue(
          `${prefix}.${declaration[1]}`,
          type!,
          body.slice(valueStart, end),
        );
        if ('error' in parsed)
          errors.push({ offset: start, message: parsed.error });
        else tokens.push(parsed.token);
      }
      pos = body[end] === ';' ? end + 1 : end;
    }
    if (!closed)
      errors.push({ offset: blockStart, message: 'unclosed token block' });
  }
  return { tokens, errors };
}

function blockValue(token: CrystalToken): string {
  const { type: _type, ...rest } = token.value as TokenValue & {
    source?: string;
    modifier?: unknown;
    parts?: unknown;
  };
  let value: string;
  if (
    rest.source !== undefined &&
    rest.modifier === undefined &&
    rest.parts === undefined
  ) {
    const source = rest.source;
    // Quotes protect section delimiters, arbitrary text and descriptor-shaped sources.
    const safe =
      token.type !== 'fontFamily' &&
      source !== '' &&
      source === source.trim() &&
      !/[;"\\<>\r\n]/.test(source) &&
      !/^\{\s*(?:"|\})/.test(source) &&
      declarationEnd(`${source};`, 0) === source.length;
    value = safe ? source : inertJson(JSON.stringify(source));
  } else value = inertJson(canonicalString(rest));
  return `${value}${token.description === undefined ? '' : ` -- ${inertJson(JSON.stringify(token.description))}`}`;
}

function printTokenBody(
  tokens: readonly CrystalToken[],
  indent: string,
  dialect: TextDialect,
): string {
  let out = '';
  let currentBlock: string | null = null;
  for (const token of tokens) {
    const path = BLOCK_PATH.exec(token.path);
    const block = path ? `${token.type} ${path[1]}` : null;
    if (block !== currentBlock) {
      if (currentBlock !== null) out += `${indent}}\n`;
      if (block !== null) out += `${indent}${block} {\n`;
      currentBlock = block;
    }
    const css =
      path && dialect === 'agent' ? printCompositeToken(path[2]!, token) : null;
    out +=
      css !== null
        ? `${indent}  ${css}\n`
        : path
          ? `${indent}  ${path[2]}: ${blockValue(token)};\n`
          : `${indent}${printTokenLine(token)}\n`;
  }
  if (currentBlock !== null) out += `${indent}}\n`;
  return out;
}

export function printTokenSets(
  sets: readonly CrystalTokenSet[],
  indent: string,
  dialect: TextDialect = 'v1',
): string {
  let out = '';
  for (const set of sets) {
    const status =
      set.status === 'enabled' ? '' : ` status=${printAttrValue(set.status)}`;
    const head = `${indent}<Tokens id=${printAttrValue(set.id)} name=${printAttrValue(set.name)}${status}`;
    if (set.tokens.length === 0) {
      out += `${head} />\n`;
      continue;
    }
    out += `${head}>\n`;
    out += printTokenBody(set.tokens, `${indent}  `, dialect);
    out += `${indent}</Tokens>\n`;
  }
  return out;
}

export function printThemes(
  groups: readonly CrystalThemeGroup[],
  indent: string,
): string {
  if (groups.length === 0) return '';
  let out = `${indent}<Themes>\n`;
  for (const group of groups) {
    const active =
      group.activeThemeId === null
        ? ''
        : ` active=${printAttrValue(group.activeThemeId)}`;
    out += `${indent}  <ThemeGroup id=${printAttrValue(group.id)} name=${printAttrValue(group.name)}${active}>\n`;
    for (const theme of group.themes) {
      out += `${indent}    <Theme id=${printAttrValue(theme.id)} name=${printAttrValue(theme.name)} sets=${printAttrValue(theme.sets)} />\n`;
    }
    out += `${indent}  </ThemeGroup>\n`;
  }
  out += `${indent}</Themes>\n`;
  return out;
}
