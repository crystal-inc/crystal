import { generateId } from '@repo/shared';
import type { NodeType } from '@repo/engine/nodes';
import type { TokenSetStatus } from '@repo/engine/tokens';
import { ATTR_BY_NAME, componentsFromAttrs } from '../model/attrs';
import { emptyDocument, withNode } from '../model/document';
import { canonicalizeValue } from '../model/numbers';
import { nodeTypeForTag } from '../model/tags';
import type { CrystalAttrValue, CrystalAttrs, CrystalDocument, CrystalNode, CrystalTextDoc, CrystalThemeGroup, CrystalTokenSet, CrystalTheme } from '../model/types';
import { emptyTextDoc, parseRichText } from './richText';
import { lineColumn, readTag, skipComment, type TagToken } from './tokenizer';
import { parseTokenLine } from './tokensSection';

export interface ParseDiagnostic {
  readonly code: 'syntax' | 'unknown-tag' | 'unknown-attr' | 'invalid-attr' | 'missing-id' | 'duplicate-id' | 'truncated' | 'structure' | 'token';
  readonly message: string;
  readonly nodeId?: string;
  readonly attr?: string;
  readonly line: number;
  readonly column: number;
}

export interface ParseOptions {
  readonly mode: 'strict' | 'lenient';
  /** Parse a bare element list (no `<Crystal>`) as children of this anchor. */
  readonly fragment?: { readonly pageId: string; readonly parentId: string | null };
}

export interface ParseResult {
  readonly doc: CrystalDocument;
  readonly diagnostics: readonly ParseDiagnostic[];
  readonly ok: boolean;
}

type Frame =
  | { kind: 'crystal' }
  | { kind: 'themes' }
  | { kind: 'themeGroup'; group: { id: string; name: string; activeThemeId: string | null; themes: CrystalTheme[] } }
  | { kind: 'page'; pageId: string }
  | { kind: 'node'; pageId: string; nodeId: string };

const STATUSES: readonly TokenSetStatus[] = ['enabled', 'reference-only', 'disabled'];

export function parse(text: string, options: ParseOptions): ParseResult {
  const lenient = options.mode === 'lenient';
  const diagnostics: ParseDiagnostic[] = [];
  let doc = emptyDocument();
  const tokenSets: CrystalTokenSet[] = [];
  const themeGroups: CrystalThemeGroup[] = [];
  const pages: { id: string; name: string }[] = [];
  const stack: Frame[] = [];
  const seenIds = new Set<string>();
  let produced = 0;

  const report = (code: ParseDiagnostic['code'], message: string, pos: number, extra: { nodeId?: string; attr?: string } = {}): void => {
    diagnostics.push({ code, message, ...extra, ...lineColumn(text, pos) });
  };
  const str = (tag: TagToken, attr: string): string | undefined => (typeof tag.attrs[attr] === 'string' ? (tag.attrs[attr] as string) : undefined);

  if (options.fragment) {
    stack.push(options.fragment.parentId === null ? { kind: 'page', pageId: options.fragment.pageId } : { kind: 'node', pageId: options.fragment.pageId, nodeId: options.fragment.parentId });
  }

  /** Where a new node goes, from the innermost page/node frame. */
  const anchor = (): { pageId: string; parentId: string | null } | null => {
    for (let i = stack.length - 1; i >= 0; i -= 1) {
      const frame = stack[i]!;
      if (frame.kind === 'node') return { pageId: frame.pageId, parentId: frame.nodeId };
      if (frame.kind === 'page') return { pageId: frame.pageId, parentId: null };
    }
    return null;
  };

  const addNode = (tag: TagToken, type: NodeType, textDoc: CrystalTextDoc | null): string | null => {
    const at = anchor();
    if (!at) {
      report('structure', `<${tag.name}> outside of a <Page>`, tag.start);
      return null;
    }
    let id = str(tag, 'id');
    if (id === undefined || id === '') {
      report('missing-id', `<${tag.name}> has no id`, tag.start);
      if (!lenient) return null;
      id = generateId();
    }
    if (seenIds.has(id)) {
      report('duplicate-id', `duplicate id "${id}"`, tag.start, { nodeId: id });
      if (!lenient) return null;
      id = `${id}-${generateId()}`;
    }
    const attrs: Record<string, CrystalAttrValue> = {};
    for (const [key, value] of Object.entries(tag.attrs)) {
      if (key === 'id') continue;
      if (key !== 'name' && !ATTR_BY_NAME.has(key)) {
        report('unknown-attr', `unknown attribute "${key}"`, tag.start, { nodeId: id, attr: key });
        continue;
      }
      attrs[key] = canonicalizeValue(value);
    }
    if (tag.name === 'Instance' && typeof attrs.of !== 'string') report('invalid-attr', 'Instance requires of="<variantId>"', tag.start, { nodeId: id, attr: 'of' });
    // Validation only: build components once so every invalid value is reported (and dropped when lenient).
    const { diagnostics: attrDiagnostics, name } = componentsFromAttrs(type, attrs, null);
    for (const d of attrDiagnostics) {
      if (d.code === 'unknown-attr') continue; // already reported above
      report('invalid-attr', d.message, tag.start, { nodeId: id, attr: d.attr });
      if (lenient) delete attrs[d.attr];
    }
    if (attrs.name === undefined) attrs.name = name;
    const node: CrystalNode = { id, type, pageId: at.pageId, parentId: at.parentId, attrs: attrs as CrystalAttrs, text: type === 'text' ? (textDoc ?? emptyTextDoc()) : null };
    doc = withNode(doc, node);
    seenIds.add(id);
    produced += 1;
    return id;
  };

  const closeTo = (predicate: (frame: Frame) => boolean, tag: TagToken): void => {
    let depth = -1;
    for (let i = stack.length - 1; i >= 0; i -= 1) {
      if (predicate(stack[i]!)) {
        depth = i;
        break;
      }
    }
    if (depth === -1) {
      report('structure', `unexpected </${tag.name}>`, tag.start);
      return;
    }
    while (stack.length > depth) stack.pop();
  };

  let pos = 0;
  while (pos < text.length) {
    const ch = text[pos]!;
    if (/\s/.test(ch)) {
      pos += 1;
      continue;
    }
    const afterComment = skipComment(text, pos);
    if (afterComment !== pos) {
      pos = afterComment;
      continue;
    }
    if (ch !== '<') {
      report('syntax', `unexpected "${ch}"`, pos);
      pos += 1;
      continue;
    }
    const tag = readTag(text, pos, lenient);
    if (!tag) {
      report('syntax', 'expected a tag', pos);
      pos += 1;
      continue;
    }
    for (const error of tag.errors) report('invalid-attr', error, tag.start, { attr: error.split(':')[0] });
    if (tag.truncated) {
      report('truncated', `input ends inside <${tag.name}>`, tag.start);
      break;
    }
    pos = tag.end;

    if (tag.kind === 'close') {
      switch (tag.name) {
        case 'Crystal':
          closeTo((f) => f.kind === 'crystal', tag);
          break;
        case 'Themes':
          closeTo((f) => f.kind === 'themes', tag);
          break;
        case 'ThemeGroup':
          closeTo((f) => f.kind === 'themeGroup', tag);
          break;
        case 'Page':
          closeTo((f) => f.kind === 'page', tag);
          break;
        default: {
          const type = nodeTypeForTag(tag.name);
          if (type === undefined) report('unknown-tag', `unknown closing tag </${tag.name}>`, tag.start);
          else closeTo((f) => f.kind === 'node', tag);
        }
      }
      continue;
    }

    switch (tag.name) {
      case 'Crystal': {
        const base = tag.attrs.baseFontSize;
        if (typeof base === 'number' && base > 0) doc = { ...doc, baseFontSize: base };
        if (tag.kind === 'open') stack.push({ kind: 'crystal' });
        break;
      }
      case 'Tokens': {
        const id = str(tag, 'id') ?? generateId();
        const status = str(tag, 'status') ?? 'enabled';
        if (!(STATUSES as readonly string[]).includes(status)) report('invalid-attr', `Tokens status "${status}"`, tag.start, { attr: 'status' });
        const tokens: CrystalTokenSet['tokens'][number][] = [];
        if (tag.kind === 'open') {
          const close = text.indexOf('</Tokens>', pos);
          const end = close === -1 ? text.length : close;
          if (close === -1) report('truncated', 'input ends inside <Tokens>', tag.start);
          const body = text.slice(pos, end);
          let lineStart = pos;
          for (const line of body.split('\n')) {
            if (line.trim() !== '') {
              const result = parseTokenLine(line);
              if ('error' in result) report('token', result.error, lineStart);
              else tokens.push(result.token);
            }
            lineStart += line.length + 1;
          }
          pos = close === -1 ? text.length : close + '</Tokens>'.length;
        }
        tokens.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
        tokenSets.push({ id, name: str(tag, 'name') ?? id, status: (STATUSES as readonly string[]).includes(status) ? (status as TokenSetStatus) : 'enabled', tokens });
        produced += 1;
        break;
      }
      case 'Themes':
        if (tag.kind === 'open') stack.push({ kind: 'themes' });
        break;
      case 'ThemeGroup': {
        const group = { id: str(tag, 'id') ?? generateId(), name: str(tag, 'name') ?? '', activeThemeId: str(tag, 'active') ?? null, themes: [] as CrystalTheme[] };
        themeGroups.push(group);
        if (tag.kind === 'open') stack.push({ kind: 'themeGroup', group });
        break;
      }
      case 'Theme': {
        const frame = stack[stack.length - 1];
        if (!frame || frame.kind !== 'themeGroup') {
          report('structure', '<Theme> outside of <ThemeGroup>', tag.start);
          break;
        }
        const sets = tag.attrs.sets;
        const record: Record<string, TokenSetStatus> = {};
        if (sets !== null && typeof sets === 'object' && !Array.isArray(sets)) {
          for (const [setId, status] of Object.entries(sets)) {
            if ((STATUSES as readonly string[]).includes(String(status))) record[setId] = status as TokenSetStatus;
            else report('invalid-attr', `Theme sets: "${setId}" has status ${JSON.stringify(status)}`, tag.start, { attr: 'sets' });
          }
        }
        frame.group.themes.push({ id: str(tag, 'id') ?? generateId(), name: str(tag, 'name') ?? '', sets: record });
        break;
      }
      case 'Page': {
        const id = str(tag, 'id') ?? generateId();
        pages.push({ id, name: str(tag, 'name') ?? 'Page' });
        produced += 1;
        if (tag.kind === 'open') stack.push({ kind: 'page', pageId: id });
        break;
      }
      default: {
        const type = nodeTypeForTag(tag.name);
        if (type === undefined) {
          report('unknown-tag', `unknown tag <${tag.name}>`, tag.start);
          if (tag.kind === 'open') {
            // Skip the unknown subtree: jump past its matching close tag when there is one.
            const close = text.indexOf(`</${tag.name}>`, pos);
            pos = close === -1 ? text.length : close + tag.name.length + 3;
          }
          break;
        }
        let textDoc: CrystalTextDoc | null = null;
        let consumedClose = false;
        if (type === 'text' && tag.kind === 'open') {
          const close = text.indexOf('</Text>', pos);
          if (close === -1) report('truncated', 'input ends inside <Text>', tag.start);
          const raw = text.slice(pos, close === -1 ? text.length : close);
          const rich = parseRichText(raw, lenient);
          for (const error of rich.errors) report('syntax', `text content: ${error}`, tag.start, { nodeId: str(tag, 'id') });
          textDoc = rich.doc;
          pos = close === -1 ? text.length : close + '</Text>'.length;
          consumedClose = true;
        }
        const id = addNode(tag, type, textDoc);
        if (tag.kind === 'open' && !consumedClose) {
          const at = anchor();
          // `at` is null only when this tag has no page/fragment context at all (already
          // reported by `addNode` as 'structure'); there is no pageId to track depth under,
          // so its children are parsed against that same missing anchor instead of crashing.
          if (at) stack.push({ kind: 'node', pageId: at.pageId, nodeId: id ?? `__rejected-${generateId()}` });
        }
      }
    }
  }

  if (stack.length > (options.fragment ? 1 : 0)) {
    const open = stack[stack.length - 1]!;
    if (!lenient || open.kind !== 'crystal') report('structure', `unclosed <${open.kind}>`, text.length);
  }

  doc = { ...doc, tokenSets, themeGroups, pages: options.fragment ? [] : pages };
  const ok = diagnostics.length === 0 || (lenient && produced > 0);
  return { doc, diagnostics, ok };
}
