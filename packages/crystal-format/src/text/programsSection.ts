import {
  RESERVED_SOURCE_TAGS,
  validateProgramDefinition,
  type ProgramDefinition,
} from '@repo/paint';
import { canonicalProgramDefinition } from '../model/programs';
import type { CrystalAttrValue } from '../model/types';
import { readTag, skipComment } from './tokenizer';
import { inertJson, printAttrValue, type TextDialect } from './values';

/**
 * The `<Programs>` section: one `<Program>` per definition, its SkSL carried
 * verbatim between `<Source>` / `</Source>` (and the optional state pass between
 * `<Pass>` / `</Pass>`). Nothing inside a body is escaped, so a source is read
 * raw up to its closing tag, which is why a source may never contain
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

// The closing tags a body is read raw up to: the same constant the validator refuses in a source.
const SOURCE_CLOSE = RESERVED_SOURCE_TAGS.source;
const PASS_CLOSE = RESERVED_SOURCE_TAGS.pass;
const PROGRAM_CLOSE = '</Program>';

/** The attributes each tag of the section knows; any other is reported and dropped. */
export const PROGRAM_ATTRS: readonly string[] = [
  'id',
  'name',
  'role',
  'inputs',
  'bleed',
];
const PROGRAM_BODY_ATTRS: Readonly<
  Record<'Source' | 'Pass', readonly string[]>
> = {
  Source: [],
  Pass: ['resolutionScale'],
};

export function printProgram(def: ProgramDefinition, indent: string): string {
  let head = `${indent}<Program id=${printAttrValue(def.id)} name=${printAttrValue(def.name)} role=${printAttrValue(def.role)}`;
  if (def.inputs.length > 0)
    head += ` inputs=${inertJson(printAttrValue(def.inputs as unknown as CrystalAttrValue))}`;
  if (def.bleed !== undefined) head += ` bleed=${printAttrValue(def.bleed)}`;
  let out = `${head}>\n${indent}  <Source>${def.source}${SOURCE_CLOSE}\n`;
  if (def.pass !== undefined) {
    out += `${indent}  <Pass resolutionScale=${printAttrValue(def.pass.resolutionScale)}>${def.pass.source}${PASS_CLOSE}\n`;
  }
  return `${out}${indent}${PROGRAM_CLOSE}\n`;
}

/** The section for `defs`, in their given order; empty when there are none. */
export function printPrograms(
  defs: Iterable<ProgramDefinition>,
  indent: string,
): string {
  let body = '';
  for (const def of defs) body += printProgram(def, `${indent}  `);
  return body === ''
    ? ''
    : `${indent}<Programs>\n${body}${indent}</Programs>\n`;
}

export interface ProgramBodyResult {
  readonly source?: string;
  readonly pass?: {
    readonly source: string;
    readonly attrs: Readonly<Record<string, CrystalAttrValue>>;
  };
  /** Index just past `</Program>` (or the end of the text when it never closes). */
  readonly end: number;
  readonly errors: readonly {
    readonly offset: number;
    readonly message: string;
  }[];
  /** Attributes `<Source>` / `<Pass>` carried that neither knows (already left out of `pass.attrs`). */
  readonly unknownAttrs: readonly {
    readonly offset: number;
    readonly tag: string;
    readonly attr: string;
  }[];
  /** The text ended before `</Program>`. */
  readonly truncated: boolean;
}

/** Reads a `<Program>`'s body, starting just past its open tag. */
export function parseProgramBody(
  text: string,
  start: number,
  lenient: boolean,
  dialect: TextDialect = 'v1',
): ProgramBodyResult {
  const errors: { offset: number; message: string }[] = [];
  const unknownAttrs: { offset: number; tag: string; attr: string }[] = [];
  let source: string | undefined;
  let pass: ProgramBodyResult['pass'];
  let pos = start;
  const readRaw = (
    from: number,
    close: string,
  ): { body: string; end: number } | null => {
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
      return {
        source,
        pass,
        end: text.length,
        errors,
        unknownAttrs,
        truncated: true,
      };
    }
    if (text.startsWith(PROGRAM_CLOSE, pos))
      return {
        source,
        pass,
        end: pos + PROGRAM_CLOSE.length,
        errors,
        unknownAttrs,
        truncated: false,
      };
    const tag =
      text.startsWith('<Source', pos) || text.startsWith('<Pass', pos)
        ? readTag(text, pos, lenient, dialect)
        : null;
    if (
      tag &&
      (tag.name === 'Source' || tag.name === 'Pass') &&
      tag.kind !== 'close' &&
      !tag.truncated
    ) {
      const close = tag.name === 'Source' ? SOURCE_CLOSE : PASS_CLOSE;
      for (const error of tag.errors)
        errors.push({
          offset: pos,
          message: `<${tag.name}> ${error.message}`,
        });
      const known = PROGRAM_BODY_ATTRS[tag.name];
      const attrs: Record<string, CrystalAttrValue> = {};
      for (const [key, value] of Object.entries(tag.attrs)) {
        if (known.includes(key)) attrs[key] = value;
        else unknownAttrs.push({ offset: pos, tag: tag.name, attr: key });
      }
      // A self-closing body tag has an empty body.
      const raw =
        tag.kind === 'selfClose'
          ? { body: '', end: tag.end }
          : readRaw(tag.end, close);
      if (!raw) {
        errors.push({
          offset: pos,
          message: `input ends inside <${tag.name}>`,
        });
        return {
          source,
          pass,
          end: text.length,
          errors,
          unknownAttrs,
          truncated: true,
        };
      }
      if (tag.name === 'Source') {
        if (source !== undefined)
          errors.push({ offset: pos, message: 'a <Program> has one <Source>' });
        else source = raw.body;
      } else if (pass !== undefined)
        errors.push({
          offset: pos,
          message: 'a <Program> has at most one <Pass>',
        });
      else pass = { source: raw.body, attrs };
      pos = raw.end;
      continue;
    }
    // Anything else: report it and resume at the program's own close.
    errors.push({
      offset: pos,
      message: 'expected <Source>, <Pass> or </Program>',
    });
    const close = text.indexOf(PROGRAM_CLOSE, pos);
    if (close === -1)
      return {
        source,
        pass,
        end: text.length,
        errors,
        unknownAttrs,
        truncated: true,
      };
    pos = close;
  }
}

/** A number attribute, accepting `{1}` or a numeric string such as `"1"`. */
function numberAttr(value: CrystalAttrValue | undefined): unknown {
  if (
    typeof value === 'string' &&
    value.trim() !== '' &&
    Number.isFinite(Number(value))
  )
    return Number(value);
  return value;
}

/**
 * The definition a `<Program>` tag's known attributes (`PROGRAM_ATTRS`) and its body describe, validated by the engine-wide
 * `validateProgramDefinition` and canonical, or the validator's reasons.
 */
export function programFromParts(
  attrs: Readonly<Record<string, CrystalAttrValue>>,
  body: ProgramBodyResult,
):
  | { ok: true; definition: ProgramDefinition }
  | { ok: false; errors: readonly string[] } {
  const candidate: Record<string, unknown> = {
    id: attrs.id,
    name: attrs.name,
    role: attrs.role,
    source: body.source,
    inputs: attrs.inputs ?? [],
  };
  if (attrs.bleed !== undefined) candidate.bleed = numberAttr(attrs.bleed);
  if (body.pass !== undefined) {
    candidate.pass = {
      source: body.pass.source,
      resolutionScale: numberAttr(body.pass.attrs.resolutionScale),
    };
  }
  const result = validateProgramDefinition(candidate);
  if (!result.ok) return { ok: false, errors: result.errors };
  return { ok: true, definition: canonicalProgramDefinition(result.value) };
}
