import { TOKEN_DOMAIN, type TokenType, type TokenValue } from '@repo/engine/tokens';
import { canonicalString } from '../model/canonical';
import type { CrystalThemeGroup, CrystalToken, CrystalTokenSet } from '../model/types';
import { printAttrValue } from './values';

/** Every Token type the engine's registry defines — derived, never hand-maintained. */
const TOKEN_TYPES: ReadonlySet<string> = new Set<TokenType>(TOKEN_DOMAIN.types.map((summary) => summary.type));

const LINE = /^(.+?):\s*([A-Za-z]+)\s*=\s*(.*)$/;
const DESCRIPTION = /\s--\s("(?:[^"\\]|\\.)*")$/;

/**
 * A `<Tokens>` body ends at the first literal `</Tokens>`, so a token's JSON must never
 * contain one. Escaping every `<` as the JSON escape `\u003c` keeps the text inert there
 * while `JSON.parse` still reads the identical string back.
 */
function inertJson(json: string): string {
  return json.replace(/</g, '\\u003c');
}

export function printTokenLine(token: CrystalToken): string {
  const { type: _type, ...rest } = token.value as TokenValue & { source?: string; modifier?: unknown; parts?: unknown };
  const onlySource = rest.source !== undefined && rest.modifier === undefined && rest.parts === undefined;
  const value = inertJson(onlySource ? JSON.stringify(rest.source) : canonicalString(rest));
  const description = token.description === undefined ? '' : ` -- ${inertJson(JSON.stringify(token.description))}`;
  return `${token.path}: ${token.type} = ${value}${description}`;
}

export function parseTokenLine(line: string): { token: CrystalToken } | { error: string } {
  const match = LINE.exec(line.trim());
  if (!match) return { error: 'expected "<path>: <type> = <value>" (missing type or "=")' };
  const [, path, type, tail] = match as unknown as [string, string, string, string];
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
  if (typeof parsed === 'string') value = { type, source: parsed } as TokenValue;
  else if (parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)) {
    const obj = parsed as Record<string, unknown>;
    const hasSource = 'source' in obj;
    const hasParts = 'parts' in obj;
    if ((hasSource && hasParts) || (!hasSource && !hasParts)) {
      return { error: 'token value must have exactly one of "source" or "parts"' };
    }
    value = { type, ...obj } as TokenValue;
  } else return { error: 'token value must be a JSON string or object' };
  const token: CrystalToken = description === undefined
    ? { path, type: type as TokenType, value }
    : { path, type: type as TokenType, value, description };
  return { token };
}

export function printTokenSets(sets: readonly CrystalTokenSet[], indent: string): string {
  let out = '';
  for (const set of sets) {
    const status = set.status === 'enabled' ? '' : ` status=${printAttrValue(set.status)}`;
    const head = `${indent}<Tokens id=${printAttrValue(set.id)} name=${printAttrValue(set.name)}${status}`;
    if (set.tokens.length === 0) {
      out += `${head} />\n`;
      continue;
    }
    out += `${head}>\n`;
    for (const token of set.tokens) out += `${indent}  ${printTokenLine(token)}\n`;
    out += `${indent}</Tokens>\n`;
  }
  return out;
}

export function printThemes(groups: readonly CrystalThemeGroup[], indent: string): string {
  if (groups.length === 0) return '';
  let out = `${indent}<Themes>\n`;
  for (const group of groups) {
    const active = group.activeThemeId === null ? '' : ` active=${printAttrValue(group.activeThemeId)}`;
    out += `${indent}  <ThemeGroup id=${printAttrValue(group.id)} name=${printAttrValue(group.name)}${active}>\n`;
    for (const theme of group.themes) {
      out += `${indent}    <Theme id=${printAttrValue(theme.id)} name=${printAttrValue(theme.name)} sets=${printAttrValue(theme.sets)} />\n`;
    }
    out += `${indent}  </ThemeGroup>\n`;
  }
  out += `${indent}</Themes>\n`;
  return out;
}
