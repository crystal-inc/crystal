import { validateProgramDefinition, type ProgramDefinition } from '@repo/paint';
import { canonicalProgramDefinition } from '../model/programs';
import type { CrystalAttrValue } from '../model/types';
import { readTag, skipComment } from './tokenizer';
import { inertJson, printAttrValue } from './values';

/**
 * The `<Programs>` section: one `<Program>` per definition, its SkSL carried
 * verbatim between `<Source>` / `</Source>` (and the optional state pass between
 * `<Pass>` / `</Pass>`). Nothing inside a body is escaped, so a source is read
 * raw up to its closing tag — which is why a source may never contain
 * `</Source>` or `</Pass>` (`validateProgramDefinition` refuses one).
 *
 * ```
 * <Programs>
 *   <Program id="p1" name="Line field" role="fill" inputs={[…]}>
 *     <Source>half4 main(float2 p) { … }</Source>
 *     <Pass resolutionScale={0.5}>…</Pass>
 *   </Program>
 * </Programs>
 * ```
 */

const SOURCE_OPEN = '<Source>';
const SOURCE_CLOSE = '</Source>';
const PASS_CLOSE = '</Pass>';
const PROGRAM_CLOSE = '</Program>';

export function printProgram(def: ProgramDefinition, indent: string): string {
  let head = `${indent}<Program id=${printAttrValue(def.id)} name=${printAttrValue(def.name)} role=${printAttrValue(def.role)}`;
  if (def.inputs.length > 0) head += ` inputs=${inertJson(printAttrValue(def.inputs as unknown as CrystalAttrValue))}`;
  if (def.bleed !== undefined) head += ` bleed=${printAttrValue(def.bleed)}`;
  let out = `${head}>\n${indent}  ${SOURCE_OPEN}${def.source}${SOURCE_CLOSE}\n`;
  if (def.pass !== undefined) {
    out += `${indent}  <Pass resolutionScale=${printAttrValue(def.pass.resolutionScale)}>${def.pass.source}${PASS_CLOSE}\n`;
  }
  return `${out}${indent}${PROGRAM_CLOSE}\n`;
}

/** The section for `defs`, in their given order; empty when there are none. */
export function printPrograms(defs: Iterable<ProgramDefinition>, indent: string): string {
  let body = '';
  for (const def of defs) body += printProgram(def, `${indent}  `);
  return body === '' ? '' : `${indent}<Programs>\n${body}${indent}</Programs>\n`;
}

export interface ProgramBodyResult {
  readonly source?: string;
  readonly pass?: { readonly source: string; readonly attrs: Readonly<Record<string, CrystalAttrValue>> };
  /** Index just past `</Program>` (or the end of the text when it never closes). */
  readonly end: number;
  readonly errors: readonly { readonly offset: number; readonly message: string }[];
  /** The text ended before `</Program>`. */
  readonly truncated: boolean;
}

/** Reads a `<Program>`'s body, starting just past its open tag. */
export function parseProgramBody(text: string, start: number, lenient: boolean): ProgramBodyResult {
  const errors: { offset: number; message: string }[] = [];
  let source: string | undefined;
  let pass: ProgramBodyResult['pass'];
  let pos = start;
  const readRaw = (from: number, close: string): { body: string; end: number } | null => {
    const at = text.indexOf(close, from);
    if (at === -1) return null;
    return { body: text.slice(from, at), end: at + close.length };
  };
  for (;;) {
    while (pos < text.length && /\s/.test(text[pos]!)) pos += 1;
    const afterComment = skipComment(text, pos);
    if (afterComment !== pos) {
      pos = afterComment;
      continue;
    }
    if (pos >= text.length) {
      errors.push({ offset: pos, message: 'input ends inside <Program>' });
      return { source, pass, end: text.length, errors, truncated: true };
    }
    if (text.startsWith(PROGRAM_CLOSE, pos)) return { source, pass, end: pos + PROGRAM_CLOSE.length, errors, truncated: false };
    if (text.startsWith(SOURCE_OPEN, pos)) {
      const raw = readRaw(pos + SOURCE_OPEN.length, SOURCE_CLOSE);
      if (!raw) {
        errors.push({ offset: pos, message: 'input ends inside <Source>' });
        return { source, pass, end: text.length, errors, truncated: true };
      }
      if (source !== undefined) errors.push({ offset: pos, message: 'a <Program> has one <Source>' });
      else source = raw.body;
      pos = raw.end;
      continue;
    }
    const tag = text.startsWith('<Pass', pos) ? readTag(text, pos, lenient) : null;
    if (tag && tag.name === 'Pass' && tag.kind === 'open' && !tag.truncated) {
      for (const error of tag.errors) errors.push({ offset: pos, message: `<Pass> ${error}` });
      const raw = readRaw(tag.end, PASS_CLOSE);
      if (!raw) {
        errors.push({ offset: pos, message: 'input ends inside <Pass>' });
        return { source, pass, end: text.length, errors, truncated: true };
      }
      if (pass !== undefined) errors.push({ offset: pos, message: 'a <Program> has at most one <Pass>' });
      else pass = { source: raw.body, attrs: tag.attrs };
      pos = raw.end;
      continue;
    }
    // Anything else: report it and resume at the program's own close.
    errors.push({ offset: pos, message: 'expected <Source>, <Pass> or </Program>' });
    const close = text.indexOf(PROGRAM_CLOSE, pos);
    if (close === -1) return { source, pass, end: text.length, errors, truncated: true };
    pos = close;
  }
}

/** A number attribute, accepting `{1}` or a numeric string such as `"1"`. */
function numberAttr(value: CrystalAttrValue | undefined): unknown {
  if (typeof value === 'string' && value.trim() !== '' && Number.isFinite(Number(value))) return Number(value);
  return value;
}

/**
 * The definition a `<Program>` tag and its body describe, validated by the engine-wide
 * `validateProgramDefinition` and canonical, or the validator's reasons.
 */
export function programFromParts(
  attrs: Readonly<Record<string, CrystalAttrValue>>,
  body: ProgramBodyResult,
): { ok: true; definition: ProgramDefinition } | { ok: false; errors: readonly string[] } {
  const unknown = Object.keys(attrs).filter((key) => !['id', 'name', 'role', 'inputs', 'bleed'].includes(key));
  const candidate: Record<string, unknown> = {
    id: attrs.id,
    name: attrs.name,
    role: attrs.role,
    source: body.source,
    inputs: attrs.inputs ?? [],
  };
  if (attrs.bleed !== undefined) candidate.bleed = numberAttr(attrs.bleed);
  if (body.pass !== undefined) {
    candidate.pass = { source: body.pass.source, resolutionScale: numberAttr(body.pass.attrs.resolutionScale) };
  }
  const result = validateProgramDefinition(candidate);
  const errors = [
    ...unknown.map((key) => `unknown attribute "${key}"`),
    ...(result.ok ? [] : result.errors),
  ];
  if (errors.length > 0 || !result.ok) return { ok: false, errors };
  return { ok: true, definition: canonicalProgramDefinition(result.value) };
}
