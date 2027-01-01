import { generateId } from '@repo/shared';
import type { NodeType } from '@repo/engine/nodes';
import type { ProgramDefinition } from '@repo/paint';
import { asPureReference, type TokenSetStatus } from '@repo/engine/tokens';
import {
  ABSENT_WHEN_SPECS,
  IMPLIED_SPECS,
  ATTR_BY_NAME,
  REPAIRABLE_SPECS,
  SUMMARY_ATTRS,
  componentsFromAttrs,
  validateNodeAttrs,
  fillsFromAttrValue,
  type AttrDiagnostic,
} from '../model/attrs';
import { nodeParentKey, parentKey } from '../model/document';
import { sameCanonical } from '../model/canonical';
import { canonicalNumber, canonicalizeValue } from '../model/numbers';
import { programsById } from '../model/programs';
import { nodeTypeForTag } from '../model/tags';
import type {
  CrystalAttrValue,
  CrystalAttrs,
  CrystalDocument,
  CrystalNode,
  CrystalPage,
  CrystalTextDoc,
  CrystalThemeGroup,
  CrystalTokenSet,
  CrystalTheme,
} from '../model/types';
import { emptyTextDoc, parseRichText, withTextRunValues } from './richText';
import { lineColumn, readTag, skipComment, type TagToken } from './tokenizer';
import type { TextDialect } from './values';
import { isAgentOnlyAttr, readAgentAttrs } from './agentDialect/agentAttrs';
import { agentExpected } from './agentDialect/keywords';
import { reconcileWithSource } from './agentDialect/reconcile';
import {
  resolveSizeReferences,
  type SizeTokens,
} from './agentDialect/sizeReferences';
import {
  splitTextTypography,
  textLiteralsWithoutRuns,
} from './agentDialect/typography';
import {
  paragraphSpacingBoundByStyle,
  splitTextParagraphSpacing,
  TEXT_PARAGRAPH_SPACING_ATTR,
} from './agentDialect/paragraphSpacing';
import {
  carryLaidOutGeometry,
  wrappedCrossAxis,
} from './agentDialect/geometry';
import {
  deriveDefaultVariant,
  lowerInstanceAttrs,
  type ComponentLookup,
  type InstanceAttr,
} from './agentDialect/components';
import type { AgentAttrError } from './agentDialect/diagnostics';
import {
  PROGRAM_ATTRS,
  parseProgramBody,
  programFromParts,
  type ProgramBodyResult,
} from './programsSection';
import { parseTokenBody } from './tokensSection';
import { INLINE_TEXT_FIELDS, lowerInlineReferences } from './inlineReferences';
import { LIBRARY_PAGE_NAME } from '@repo/workspace';
import { lowerCompositeReferences } from './compositeReferences';
import {
  isTextLiteral,
  keepRunTypography,
  overriddenFields,
  overrideTypographyFields,
  styleFields,
  textBound,
  type ParseDetached,
} from './typographyOverrides';
import { createTextTokenContext } from './tokenContext';

// The tokenizer already sorted object keys and normalized braced numbers. Node
// attributes historically round numbers again, which matters at large magnitudes.
// Retain a parsed subtree whenever that numeric pass leaves it unchanged.
function finalizeNodeValue(value: CrystalAttrValue): CrystalAttrValue {
  if (typeof value === 'number') return canonicalNumber(value);
  if (value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) {
    let changed: CrystalAttrValue[] | undefined;
    for (let index = 0; index < value.length; index++) {
      const child = finalizeNodeValue(value[index]!);
      if (child !== value[index]) (changed ??= [...value])[index] = child;
    }
    return changed ?? value;
  }
  if (Object.getPrototypeOf(value) !== Object.prototype)
    return canonicalizeValue(value);
  const attrs = value as Readonly<Record<string, CrystalAttrValue>>;
  let changed: Record<string, CrystalAttrValue> | undefined;
  for (const key of Object.keys(attrs)) {
    const child = finalizeNodeValue(attrs[key]!);
    if (child !== attrs[key]) (changed ??= { ...attrs })[key] = child;
  }
  return changed ?? value;
}

export interface ParseDiagnostic {
  readonly code:
    | 'syntax'
    | 'unknown-tag'
    | 'unknown-attr'
    | 'invalid-attr'
    | 'missing-id'
    | 'duplicate-id'
    | 'truncated'
    | 'structure'
    | 'token'
    | 'program';
  readonly message: string;
  readonly nodeId?: string;
  readonly attr?: string;
  /** Which part of the attribute's value the diagnostic is about, e.g. `entry 2 "id"`. */
  readonly detail?: string;
  /** A lenient repair removed a whole part (`'part'`) or the whole value (`'value'`); see `AttrDiagnostic.loss`. */
  readonly loss?: 'part' | 'value';
  readonly partId?: string;
  /**
   * What the reader accepts where the value was refused, and a short excerpt of what it got
   * (`detail`, when set, says which part of the value). Set on value errors that know both.
   */
  readonly expected?: string;
  readonly got?: string;
  readonly line: number;
  readonly column: number;
}

export interface ParseOptions {
  readonly mode: 'strict' | 'lenient';
  /** Read/candidate snapshots retain identities and last valid values for short agent edits. */
  readonly sourceDocuments?: readonly CrystalDocument[];
  /**
   * `'agent'` reads the agent dialect (`text/agentDialect/`): every v1 text with the same
   * meaning, plus `'…'` attribute values, `fill="none"` / `stroke="none"`, the omissions in
   * `AGENT_DEFAULTS`, and source reconciliation against `sourceDocuments`. A `.crystal` file
   * is v1, the default: its import never reads the dialect.
   */
  readonly dialect?: 'agent';
  /** Parse a bare element list (no `<Crystal>`) as children of this anchor. */
  readonly fragment?: {
    readonly pageId: string;
    readonly parentId: string | null;
    /** Attribute-only edits act on this existing document. Ordinary fragments
     * must still provide their own runs to carry literal typography. */
    readonly attributeText?: CrystalTextDoc | null;
  };
}

/**
 * A value the agent dialect read, but not exactly as written: it does not refuse the text or
 * count against `ok`, and a writer is told what was stored instead (plan: `ignored`).
 */
export interface ParseIgnored {
  readonly code: 'converted';
  readonly message: string;
  readonly nodeId: string;
  readonly attr: string;
  /** Which part of the value, e.g. `layer 2, stop 1`. */
  readonly detail?: string;
  readonly line: number;
  readonly column: number;
}

export interface ParseResult {
  /** Plain fields written on an attribute-only tag, applied to the existing runs. */
  readonly attributeText?: CrystalTextDoc;
  readonly doc: CrystalDocument;
  readonly diagnostics: readonly ParseDiagnostic[];
  readonly ok: boolean;
  /** Agent dialect only, and only when non-empty: values stored other than as written. */
  readonly ignored?: readonly ParseIgnored[];
  /**
   * Only when non-empty: each property of a Text style a plain value written beside it took
   * over (`size={14}` on a Text with `typography="{type.body}"`), the other properties still
   * following the Typography Token; `source: null` for a value the style defines no part for.
   */
  readonly detached?: readonly ParseDetached[];
}

type Frame =
  | { kind: 'crystal' }
  | { kind: 'themes' }
  | { kind: 'programs' }
  | {
      kind: 'themeGroup';
      group: {
        id: string;
        name: string;
        activeThemeId: string | null;
        themes: CrystalTheme[];
      };
    }
  | { kind: 'page'; pageId: string }
  /** A node whose own id was rejected (missing/duplicate in strict mode) or whose anchor
   * was itself rejected. It still occupies a stack frame (so its own closing tag matches
   * and its subtree is still walked for diagnostics) but carries no pageId/nodeId: nothing
   * under it may reach `doc.nodes` or `childOrder`, ever, under any placeholder id. */
  | { kind: 'node'; tag: string; rejected: true }
  | {
      kind: 'node';
      tag: string;
      rejected: false;
      pageId: string;
      nodeId: string;
    };

const STATUSES: readonly TokenSetStatus[] = [
  'enabled',
  'reference-only',
  'disabled',
];

/** Whether `doc` holds any text run (a Text's literal typography needs one to land on). */
function hasTextRun(doc: CrystalTextDoc): boolean {
  const visit = (node: { type?: string; content?: unknown }): boolean =>
    node.type === 'text' ||
    (Array.isArray(node.content) &&
      node.content.some((child) => visit(child as never)));
  return visit(doc as never);
}

export function parse(text: string, options: ParseOptions): ParseResult {
  const lenient = options.mode === 'lenient';
  const dialect: TextDialect = options.dialect ?? 'v1';
  /** The node a writer read under `id`: the first source document holding it. */
  const sourceNode = (id: string): CrystalNode | undefined => {
    for (const doc of options.sourceDocuments ?? []) {
      const node = doc.nodes.get(id);
      if (node) return node;
    }
    return undefined;
  };
  /**
   * Whether the writer read `source` laid out by its parent's flow, under `parentId`: the
   * agent view showed it with no position.
   */
  const readInFlow = (
    source: CrystalNode | undefined,
    parentId: string | null,
  ): boolean =>
    source !== undefined &&
    source.parentId !== null &&
    source.parentId === parentId &&
    source.attrs.absolute !== true &&
    sourceNode(source.parentId)?.attrs.layout !== undefined;
  const diagnostics: ParseDiagnostic[] = [];
  const ignored: ParseIgnored[] = [];
  // Built in place and assembled once at the end: folding through `withNode` copied both
  // Maps per node, which made a parse quadratic in the node count.
  const nodes = new Map<string, CrystalNode>();
  const childOrder = new Map<string, string[]>();
  let baseFontSize = 16;
  /** The base font size Tokens resolve with: a fragment's is its first source document's. */
  const tokenBaseFontSize = (): number =>
    options.fragment
      ? (options.sourceDocuments?.[0]?.baseFontSize ?? baseFontSize)
      : baseFontSize;
  const tokenSets: CrystalTokenSet[] = [];
  const themeGroups: CrystalThemeGroup[] = [];
  const programs: ProgramDefinition[] = [];
  const seenProgramIds = new Set<string>();
  const pages: CrystalPage[] = [];
  const stack: Frame[] = [];
  const seenIds = new Set<string>();
  let attributeText: CrystalTextDoc | undefined;
  const detached: ParseDetached[] = [];
  /** Plain typography a Text states beside its Text style, applied once the style is lowered. */
  const textOverrides = new Map<string, Record<string, CrystalAttrValue>>();
  /** Agent dialect: Texts that state `paragraphSpacing`, checked once their style is lowered. */
  const textSpacingIds = new Set<string>();
  const compositeNodes = new Map<
    string,
    {
      attrs: CrystalAttrs;
      position: number;
      /** Agent dialect: what runs on the lowered node before it is reconciled with source. */
      afterLowering?: (attrs: CrystalAttrs) => CrystalAttrs;
      spelled?: ReadonlySet<string>;
    }
  >();
  /** Agent-dialect components resolved once the whole text is read (sets before instances). */
  const agentComponents: {
    id: string;
    tag: 'ComponentSet' | 'Instance';
    extra: InstanceAttr[];
    position: number;
  }[] = [];
  let produced = 0;
  const inFragment = options.fragment !== undefined;
  /**
   * The Tokens each size reference reaches, by reference, made as the text is read. A whole
   * document's `<Tokens>` and `<Themes>` come before its pages, as `print` writes them.
   */
  const sizeTokens = new Map<
    string,
    ReturnType<typeof createTextTokenContext>
  >();
  // A fragment's anchor occupies stack[0] but was never opened by any text in `text`: no
  // closing tag may pop it, and nothing above it may be treated as "still open" at EOF.
  const floor = inFragment ? 1 : 0;

  const report = (
    code: ParseDiagnostic['code'],
    message: string,
    pos: number,
    extra: {
      nodeId?: string;
      attr?: string;
      detail?: string;
      loss?: 'part' | 'value';
      partId?: string;
      expected?: string;
      got?: string;
    } = {},
  ): void => {
    diagnostics.push({ code, message, ...extra, ...lineColumn(text, pos) });
  };
  const str = (tag: TagToken, attr: string): string | undefined =>
    typeof tag.attrs[attr] === 'string'
      ? (tag.attrs[attr] as string)
      : undefined;

  if (options.fragment) {
    stack.push(
      options.fragment.parentId === null
        ? { kind: 'page', pageId: options.fragment.pageId }
        : {
            kind: 'node',
            tag: '#fragment',
            rejected: false,
            pageId: options.fragment.pageId,
            nodeId: options.fragment.parentId,
          },
    );
  }

  /** Where a new node goes, from the innermost page/node frame, and whether that lookup
   * bottomed out on a rejected node (as opposed to no page context at all). A rejected
   * node's subtree has no anchor: the rejection does not stop at the node itself, it
   * blocks the whole subtree from reaching the document. */
  const lookupAnchor = (): {
    at: { pageId: string; parentId: string | null } | null;
    insideRejected: boolean;
  } => {
    for (let i = stack.length - 1; i >= 0; i -= 1) {
      const frame = stack[i]!;
      if (frame.kind === 'node') {
        return frame.rejected
          ? { at: null, insideRejected: true }
          : {
              at: { pageId: frame.pageId, parentId: frame.nodeId },
              insideRejected: false,
            };
      }
      if (frame.kind === 'page')
        return {
          at: { pageId: frame.pageId, parentId: null },
          insideRejected: false,
        };
    }
    return { at: null, insideRejected: false };
  };

  const addNode = (
    tag: TagToken,
    type: NodeType,
    textDoc: CrystalTextDoc | null,
    textBindings: Record<string, CrystalAttrValue> = {},
  ): string | null => {
    const { at, insideRejected } = lookupAnchor();
    if (!at) {
      report(
        'structure',
        insideRejected
          ? `<${tag.name}> is inside a rejected node`
          : `<${tag.name}> outside of a <Page>`,
        tag.start,
      );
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
    let attrs: Record<string, CrystalAttrValue> = {};
    const reportAgentError = (error: AgentAttrError, pos: number): void =>
      report(error.code ?? 'invalid-attr', error.message, pos, {
        nodeId: id,
        attr: error.attr,
        ...(error.expected === undefined ? {} : { expected: error.expected }),
        ...(error.got === undefined ? {} : { got: error.got }),
        ...(error.detail === undefined ? {} : { detail: error.detail }),
      });
    // Whether the parent lays this node out: a page root has no parent layout, and a
    // fragment's anchor may be known only to the source documents.
    const parent =
      at.parentId === null
        ? undefined
        : (nodes.get(at.parentId) ?? sourceNode(at.parentId));
    const parentLayout =
      at.parentId === null
        ? false
        : parent && parent.attrs.layout !== undefined;
    function starHint(key: string): string {
      if (type !== 'star' || dialect !== 'agent') return '';
      if (key === 'pointCount' || key === 'points')
        return '. Use "sides" on <Star>';
      if (key === 'innerRadiusRatio' || key === 'innerRadius')
        return '. Use "innerRatio" on <Star>';
      return '';
    }
    const instanceAttrs: InstanceAttr[] = [];
    const overrides: Record<string, CrystalAttrValue> = {};
    for (const [key, value] of Object.entries(tag.attrs)) {
      if (key === 'id') continue;
      if (SUMMARY_ATTRS.has(key)) continue; // a collapsed line's summary: accepted, never stored
      // An instance's properties and text layers resolve once the whole text is read.
      if (
        dialect === 'agent' &&
        tag.name === 'Instance' &&
        key !== 'name' &&
        !ATTR_BY_NAME.has(key) &&
        !isAgentOnlyAttr(type, key)
      ) {
        instanceAttrs.push([key, finalizeNodeValue(value)]);
        continue;
      }
      if (
        key !== 'name' &&
        !ATTR_BY_NAME.has(key) &&
        !(dialect === 'agent' && isAgentOnlyAttr(type, key)) &&
        !(
          type === 'text' &&
          (Object.hasOwn(INLINE_TEXT_FIELDS, key) || key === 'typography')
        )
      ) {
        report(
          'unknown-attr',
          `unknown attribute "${key}"` + starHint(key),
          tag.start,
          {
            nodeId: id,
            attr: key,
          },
        );
        continue;
      }
      // A plain value on a Text goes on every run; beside a Text style it takes over that one
      // property of the style, and beside a reference to another field it is that field's own.
      if (type === 'text' && isTextLiteral(key, value)) {
        overrides[key] = finalizeNodeValue(value);
        continue;
      }
      if (
        type === 'text' &&
        key === 'typography' &&
        !(
          typeof value === 'string' &&
          value.trim().startsWith('{') &&
          asPureReference(value) !== null
        )
      ) {
        report(
          'syntax',
          `${key}: expected a Token reference, e.g. "{type.body}"; write a plain value as its own attribute, e.g. size={16}`,
          tag.start,
          { nodeId: id, attr: key },
        );
        continue;
      }
      attrs[key] = finalizeNodeValue(value);
    }
    const fallback = sourceNode(id);
    let agentRead: ReturnType<typeof readAgentAttrs> | undefined;
    let resolvedSizes: CrystalAttrs = {};
    if (dialect === 'agent') {
      const parentCrossAxis = wrappedCrossAxis(parent?.attrs);
      const written: CrystalNode = {
        id,
        type,
        pageId: at.pageId,
        parentId: at.parentId,
        attrs,
        text: null,
      };
      const tokensFor = (reference: string): SizeTokens => {
        let context = sizeTokens.get(reference);
        if (!context) {
          try {
            context = createTextTokenContext(
              { baseFontSize, nodes, tokenSets, themeGroups },
              options.sourceDocuments,
              inFragment,
              reference,
            );
          } catch (error) {
            return {
              problem: error instanceof Error ? error.message : String(error),
            };
          }
          sizeTokens.set(reference, context);
        }
        return {
          snapshot: context.forNode(written),
          baseFontSize: tokenBaseFontSize(),
        };
      };
      const sizes = resolveSizeReferences(attrs, fallback?.attrs, tokensFor);
      resolvedSizes = sizes.resolved;
      agentRead = readAgentAttrs(type, sizes.attrs, {
        id,
        ...(fallback ? { source: fallback.attrs } : {}),
        tag: tag.name,
        parentLayout,
        ...(parentCrossAxis ? { parentCrossAxis } : {}),
      });
      attrs = { ...agentRead.attrs, ...sizes.references };
      for (const error of [...sizes.errors, ...agentRead.diagnostics])
        reportAgentError(error, tag.start);
      for (const note of agentRead.notes)
        ignored.push({
          code: 'converted',
          message: note.message,
          nodeId: id,
          attr: note.attr,
          ...(note.detail === undefined ? {} : { detail: note.detail }),
          ...lineColumn(text, tag.start),
        });
    }
    if (Object.keys(textBindings).length > 0) {
      const explicit = attrs.bind;
      if (
        explicit !== null &&
        typeof explicit === 'object' &&
        !Array.isArray(explicit)
      ) {
        for (const [key, source] of Object.entries(explicit)) {
          if (
            Object.hasOwn(textBindings, key) &&
            !sameCanonical(source, textBindings[key])
          )
            report(
              'syntax',
              `inline text reference conflicts with bind target "${key}"`,
              tag.start,
              { nodeId: id, attr: 'bind' },
            );
        }
      }
      attrs.bind = {
        ...(typeof explicit === 'object' && !Array.isArray(explicit)
          ? explicit
          : {}),
        ...textBindings,
      };
    }
    const deferred: Record<string, CrystalAttrValue> = {};
    for (const attr of ['typography', 'effects', 'stroke']) {
      const value = attrs[attr];
      if (
        typeof value !== 'string' ||
        !value.trim().startsWith('{') ||
        asPureReference(value) === null
      )
        continue;
      deferred[attr] = value;
      if (attr === 'stroke') attrs.stroke = '#000000';
      else delete attrs[attr];
    }
    const afterLowering = agentRead?.afterLowering;
    if (Object.keys(deferred).length > 0)
      compositeNodes.set(id, {
        attrs: deferred,
        position: tag.start,
        ...(afterLowering && 'stroke' in deferred ? { afterLowering } : {}),
        ...(agentRead ? { spelled: agentRead.spelled } : {}),
      });
    const lowered = lowerInlineReferences(attrs, {
      ...fallback?.attrs,
      ...resolvedSizes,
    });
    for (const error of lowered.errors)
      report('syntax', error.message, tag.start, {
        nodeId: id,
        attr: error.attr,
      });
    attrs = lowered.attrs;
    let nodeText = textDoc;
    if (Object.keys(overrides).length > 0) {
      // A `typography` reference lowers once the whole text is read; a stated style now.
      if ('typography' in deferred) textOverrides.set(id, overrides);
      else {
        const taken = overrideTypographyFields(
          { id, attrs, text: textDoc },
          overrides,
          dialect,
        );
        // A run's own value (`<span weight={600}>`) stays that run's.
        const kept = keepRunTypography(
          { id, attrs: taken.attrs, text: taken.text },
          textDoc,
          overriddenFields(overrides),
        );
        attrs = kept.attrs;
        nodeText = kept.text;
        // A Text with no Token bound and text to carry them simply holds the values on its runs.
        if (
          textBound(attrs, taken.detached) ||
          !textDoc ||
          !hasTextRun(textDoc)
        )
          detached.push(...taken.detached);
        for (const problem of taken.problems)
          report('syntax', problem.message, tag.start, { nodeId: id });
      }
    }
    if (afterLowering && !('stroke' in deferred))
      attrs = { ...afterLowering(attrs) };
    if (agentRead)
      attrs = {
        ...carryLaidOutGeometry(
          reconcileWithSource(
            type,
            attrs,
            fallback,
            undefined,
            agentRead.spelled,
          ),
          fallback?.attrs,
          parentLayout,
          readInFlow(fallback, at.parentId),
        ),
      };
    if (tag.name === 'Instance' && typeof attrs.of !== 'string')
      report('invalid-attr', 'Instance requires of="<variantId>"', tag.start, {
        nodeId: id,
        attr: 'of',
      });
    // A value the format treats as absent (e.g. `behavior={[]}`) is no attribute at all.
    for (const spec of ABSENT_WHEN_SPECS) {
      if (spec.attr in attrs && spec.absentWhen!(attrs[spec.attr]!))
        delete attrs[spec.attr];
    }
    // Lenient part-by-part repair first: a repairable attribute keeps its valid parts
    // instead of being dropped whole by the validation below.
    if (lenient) {
      for (const spec of REPAIRABLE_SPECS) {
        if (!(spec.attr in attrs)) continue;
        const repaired = spec.repair!(attrs[spec.attr]!);
        for (const p of repaired.problems) {
          report('invalid-attr', p.message, tag.start, {
            nodeId: id,
            attr: p.attr,
            ...(p.detail === undefined ? {} : { detail: p.detail }),
            ...(p.loss === undefined ? {} : { loss: p.loss }),
            ...(p.partId === undefined ? {} : { partId: p.partId }),
          });
        }
        if (repaired.value === undefined) delete attrs[spec.attr];
        else attrs[spec.attr] = repaired.value;
      }
    }
    // Validate every attribute before a lenient import drops the invalid ones.
    const { diagnostics: attrDiagnostics, name } = validateNodeAttrs(
      type,
      attrs,
    );
    const reportedAttrs = new Set<string>();
    const dropInvalid = (found: readonly AttrDiagnostic[]): number => {
      let dropped = 0;
      for (const d of found) {
        if (d.code === 'unknown-attr') continue; // already reported above
        if (!reportedAttrs.has(d.attr)) {
          reportedAttrs.add(d.attr);
          report('invalid-attr', d.message + starHint(d.attr), tag.start, {
            nodeId: id,
            attr: d.attr,
            ...(d.expected === undefined
              ? {}
              : {
                  expected:
                    dialect === 'agent'
                      ? agentExpected(d.attr, d.expected)
                      : d.expected,
                }),
            ...(d.got === undefined ? {} : { got: d.got }),
          });
        }
        if (lenient && d.attr in attrs) {
          delete attrs[d.attr];
          dropped += 1;
        }
      }
      return dropped;
    };
    // Lenient repair RE-VALIDATES after each drop: removing one attribute can invalidate
    // another (a companion whose primary was dropped), and a node that still carried an
    // invalid attribute would be rejected whole by `applyPatch`, taking its subtree with it.
    // Every pass that continues deletes at least one attribute, so the attribute count bounds it.
    let dropped = dropInvalid(attrDiagnostics);
    for (
      let pass = Object.keys(attrs).length;
      lenient && dropped > 0 && pass > 0;
      pass -= 1
    ) {
      dropped = dropInvalid(validateNodeAttrs(type, attrs).diagnostics);
    }
    // An attribute the workspace read always states (`gap` on a layout frame) means its
    // implied value when the text leaves it out.
    for (const spec of IMPLIED_SPECS) {
      const implied = spec.impliedBy!;
      if (implied.attr in attrs && !(spec.attr in attrs))
        attrs[spec.attr] = implied.value;
    }
    if (attrs.name === undefined) attrs.name = name;
    const node: CrystalNode = {
      id,
      type,
      pageId: at.pageId,
      parentId: at.parentId,
      attrs: attrs as CrystalAttrs,
      text: type === 'text' ? (nodeText ?? emptyTextDoc()) : null,
    };
    nodes.set(id, node);
    const key = nodeParentKey(node);
    const siblings = childOrder.get(key);
    if (siblings) siblings.push(id);
    else childOrder.set(key, [id]);
    seenIds.add(id);
    if (
      dialect === 'agent' &&
      (tag.name === 'ComponentSet' || tag.name === 'Instance')
    )
      agentComponents.push({
        id,
        tag: tag.name,
        extra: instanceAttrs,
        position: tag.start,
      });
    produced += 1;
    return id;
  };

  const frameLabel = (frame: Frame): string => {
    switch (frame.kind) {
      case 'crystal':
        return 'Crystal';
      case 'themes':
        return 'Themes';
      case 'programs':
        return 'Programs';
      case 'themeGroup':
        return 'ThemeGroup';
      case 'page':
        return 'Page';
      case 'node':
        return frame.tag;
    }
  };

  const reportUnclosed = (frame: Frame, pos: number): void => {
    report(
      'structure',
      `unclosed <${frameLabel(frame)}>`,
      pos,
      frame.kind === 'node' && !frame.rejected ? { nodeId: frame.nodeId } : {},
    );
  };

  /** Pops down to (and including) the nearest frame matching `predicate`, at or above
   * `floor`. Every frame popped ABOVE the match was never properly closed and gets an
   * `unclosed` diagnostic; the matched frame itself is the one this closing tag legitimately
   * closes, so it gets none. No match at or above `floor` (including an attempt to close
   * past a fragment's synthetic anchor) reports `unexpected </Tag>` and pops nothing. */
  const closeTo = (
    predicate: (frame: Frame) => boolean,
    tag: TagToken,
  ): void => {
    let depth = -1;
    for (let i = stack.length - 1; i >= floor; i -= 1) {
      if (predicate(stack[i]!)) {
        depth = i;
        break;
      }
    }
    if (depth === -1) {
      report('structure', `unexpected </${tag.name}>`, tag.start);
      return;
    }
    while (stack.length - 1 > depth) reportUnclosed(stack.pop()!, tag.start);
    stack.pop();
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
    const tag = readTag(text, pos, lenient, dialect);
    if (!tag) {
      report('syntax', 'expected a tag', pos);
      pos += 1;
      continue;
    }
    for (const error of tag.errors)
      report('invalid-attr', error.message, tag.start, {
        attr: error.attr ?? error.message.split(':')[0],
        ...(error.expected === undefined ? {} : { expected: error.expected }),
        ...(error.got === undefined ? {} : { got: error.got }),
      });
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
        case 'Programs':
          closeTo((f) => f.kind === 'programs', tag);
          break;
        case 'ThemeGroup':
          closeTo((f) => f.kind === 'themeGroup', tag);
          break;
        case 'Page':
        case 'Components':
          closeTo((f) => f.kind === 'page', tag);
          break;
        default: {
          const type = nodeTypeForTag(tag.name);
          if (type === undefined)
            report(
              'unknown-tag',
              `unknown closing tag </${tag.name}>`,
              tag.start,
            );
          else closeTo((f) => f.kind === 'node' && f.tag === tag.name, tag);
        }
      }
      continue;
    }

    switch (tag.name) {
      case 'Crystal': {
        const base = tag.attrs.baseFontSize;
        if (typeof base === 'number' && base > 0) baseFontSize = base;
        if (inFragment)
          report('structure', '<Crystal> inside a fragment', tag.start);
        if (tag.kind === 'open') stack.push({ kind: 'crystal' });
        break;
      }
      case 'Tokens': {
        if (inFragment)
          report('structure', '<Tokens> inside a fragment', tag.start);
        else if (stack.some((f) => f.kind === 'page' || f.kind === 'node'))
          report(
            'structure',
            '<Tokens> must not be inside a <Page> or node',
            tag.start,
          );
        const id = str(tag, 'id') ?? generateId();
        const status = str(tag, 'status') ?? 'enabled';
        if (!(STATUSES as readonly string[]).includes(status))
          report('invalid-attr', `Tokens status "${status}"`, tag.start, {
            attr: 'status',
          });
        const tokens: CrystalTokenSet['tokens'][number][] = [];
        if (tag.kind === 'open') {
          const close = text.indexOf('</Tokens>', pos);
          const end = close === -1 ? text.length : close;
          if (close === -1)
            report('truncated', 'input ends inside <Tokens>', tag.start);
          const body = text.slice(pos, end);
          const parsedTokens = parseTokenBody(body, dialect);
          tokens.push(...parsedTokens.tokens);
          for (const error of parsedTokens.errors)
            report('token', error.message, pos + error.offset);
          pos = close === -1 ? text.length : close + '</Tokens>'.length;
        }
        tokens.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
        tokenSets.push({
          id,
          name: str(tag, 'name') ?? id,
          status: (STATUSES as readonly string[]).includes(status)
            ? (status as TokenSetStatus)
            : 'enabled',
          tokens,
        });
        produced += 1;
        break;
      }
      case 'Themes':
        if (inFragment)
          report('structure', '<Themes> inside a fragment', tag.start);
        else if (stack.some((f) => f.kind === 'page' || f.kind === 'node'))
          report(
            'structure',
            '<Themes> must not be inside a <Page> or node',
            tag.start,
          );
        if (tag.kind === 'open') stack.push({ kind: 'themes' });
        break;
      case 'Programs':
        if (inFragment)
          report('structure', '<Programs> inside a fragment', tag.start);
        else if (stack.some((f) => f.kind === 'page' || f.kind === 'node'))
          report(
            'structure',
            '<Programs> must not be inside a <Page> or node',
            tag.start,
          );
        if (tag.kind === 'open') stack.push({ kind: 'programs' });
        break;
      case 'Program': {
        const top = stack[stack.length - 1];
        if (!top || top.kind !== 'programs')
          report('structure', '<Program> outside of <Programs>', tag.start);
        const body: ProgramBodyResult =
          tag.kind === 'open'
            ? parseProgramBody(text, pos, lenient, dialect)
            : { end: pos, errors: [], unknownAttrs: [], truncated: false };
        pos = body.end;
        // A truncated body ends with its truncation error; every other body error is the program's.
        body.errors.forEach((error, index) =>
          report(
            body.truncated && index === body.errors.length - 1
              ? 'truncated'
              : 'program',
            error.message,
            error.offset,
          ),
        );
        if (!top || top.kind !== 'programs') break;
        const id = str(tag, 'id');
        const attrSubject = id === undefined || id === '' ? {} : { nodeId: id };
        // An attribute no program tag knows is reported and dropped, as on a node, whether
        // or not the program itself survives its id checks.
        const known: Record<string, CrystalAttrValue> = {};
        for (const [key, value] of Object.entries(tag.attrs)) {
          if (PROGRAM_ATTRS.includes(key)) known[key] = value;
          else
            report(
              'unknown-attr',
              `unknown attribute "${key}" on <Program>`,
              tag.start,
              { ...attrSubject, attr: key },
            );
        }
        for (const unknown of body.unknownAttrs)
          report(
            'unknown-attr',
            `unknown attribute "${unknown.attr}" on <${unknown.tag}>`,
            unknown.offset,
            { ...attrSubject, attr: unknown.attr },
          );
        if (id === undefined || id === '') {
          report('missing-id', '<Program> has no id', tag.start);
          break;
        }
        if (seenProgramIds.has(id)) {
          report('duplicate-id', `duplicate program id "${id}"`, tag.start, {
            nodeId: id,
          });
          break;
        }
        const built = programFromParts(known, body);
        if (!built.ok) {
          for (const error of built.errors)
            report('program', `program "${id}": ${error}`, tag.start, {
              nodeId: id,
            });
          break;
        }
        seenProgramIds.add(id);
        programs.push(built.definition);
        produced += 1;
        break;
      }
      case 'ThemeGroup': {
        if (stack.some((f) => f.kind === 'page' || f.kind === 'node'))
          report(
            'structure',
            '<ThemeGroup> must not be inside a <Page> or node',
            tag.start,
          );
        const group = {
          id: str(tag, 'id') ?? generateId(),
          name: str(tag, 'name') ?? '',
          activeThemeId: str(tag, 'active') ?? null,
          themes: [] as CrystalTheme[],
        };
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
            if ((STATUSES as readonly string[]).includes(String(status)))
              record[setId] = status as TokenSetStatus;
            else
              report(
                'invalid-attr',
                `Theme sets: "${setId}" has status ${JSON.stringify(status)}`,
                tag.start,
                { attr: 'sets' },
              );
          }
        }
        frame.group.themes.push({
          id: str(tag, 'id') ?? generateId(),
          name: str(tag, 'name') ?? '',
          sets: record,
        });
        break;
      }
      case 'Page': {
        if (inFragment)
          report('structure', '<Page> inside a fragment', tag.start);
        else {
          const top = stack[stack.length - 1];
          if (!top || top.kind !== 'crystal')
            report(
              'structure',
              '<Page> must be directly under <Crystal>',
              tag.start,
            );
        }
        const id = str(tag, 'id') ?? generateId();
        // A role this reader does not know is an ordinary page, as a newer file may carry one.
        const role = str(tag, 'role');
        pages.push({
          id,
          name: str(tag, 'name') ?? 'Page',
          ...(role === 'library' ? { role } : {}),
        });
        produced += 1;
        if (tag.kind === 'open') stack.push({ kind: 'page', pageId: id });
        break;
      }
      case 'Components': {
        // The agent view's form of the document's library page (see `pageWrapper`).
        if (inFragment)
          report('structure', '<Components> inside a fragment', tag.start);
        else {
          const top = stack[stack.length - 1];
          if (!top || top.kind !== 'crystal')
            report(
              'structure',
              '<Components> must be directly under <Crystal>',
              tag.start,
            );
        }
        const id = str(tag, 'id') ?? generateId();
        pages.push({ id, name: LIBRARY_PAGE_NAME, role: 'library' });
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
        let textBindings: Record<string, CrystalAttrValue> = {};
        let nodeTag = tag;
        let textLiterals: Record<string, CrystalAttrValue> = {};
        let textRefused = false;
        if (type === 'text' && dialect === 'agent') {
          const split = splitTextTypography(tag.attrs);
          nodeTag = { ...tag, attrs: split.attrs };
          textLiterals = split.literals;
          for (const error of split.errors)
            report('invalid-attr', error.error, tag.start, {
              nodeId: str(tag, 'id'),
              attr: error.attr,
              expected: error.expected,
              got: error.got,
            });
        }
        // The Text's paragraph spacing, given to every paragraph that states none.
        let textSpacing: number | undefined;
        if (type === 'text' && dialect === 'agent') {
          const spacing = splitTextParagraphSpacing(nodeTag.attrs);
          nodeTag = { ...nodeTag, attrs: spacing.attrs };
          textSpacing = spacing.value;
          if (spacing.error)
            report('invalid-attr', spacing.error.error, tag.start, {
              nodeId: str(tag, 'id'),
              attr: TEXT_PARAGRAPH_SPACING_ATTR,
              expected: spacing.error.expected,
              got: spacing.error.got,
            });
          else if (textSpacing !== undefined && tag.kind !== 'open')
            report(
              'invalid-attr',
              `${TEXT_PARAGRAPH_SPACING_ATTR}: a Text's paragraph spacing goes to its paragraphs, and this Text has none; write the text inside <Text>…</Text>`,
              tag.start,
              {
                nodeId: str(tag, 'id'),
                attr: TEXT_PARAGRAPH_SPACING_ATTR,
                expected: '<Text …>text</Text>',
                got: TEXT_PARAGRAPH_SPACING_ATTR,
              },
            );
        }
        if (type === 'text' && tag.kind === 'open') {
          const close = text.indexOf('</Text>', pos);
          if (close === -1)
            report('truncated', 'input ends inside <Text>', tag.start);
          const raw = text.slice(pos, close === -1 ? text.length : close);
          const fallbackText = options.sourceDocuments
            ?.map((doc) => doc.nodes.get(str(tag, 'id') ?? '')?.text)
            .find((doc) => doc != null);
          const fallbackNode = sourceNode(str(tag, 'id') ?? '');
          const fillAttr = fallbackNode?.attrs.fill ?? tag.attrs.fill;
          const fallbackFill =
            fillAttr === undefined
              ? undefined
              : fillsFromAttrValue(fillAttr).fills;
          const rich = parseRichText(
            raw,
            lenient,
            fallbackText ?? undefined,
            fallbackFill,
            dialect,
            textLiterals,
            textSpacing,
          );
          textBindings = rich.bindings ?? {};
          for (const problem of rich.problems)
            report('syntax', `text content: ${problem.message}`, tag.start, {
              nodeId: str(tag, 'id'),
              ...(problem.expected === undefined
                ? {}
                : { expected: problem.expected }),
              ...(problem.got === undefined ? {} : { got: problem.got }),
            });
          textDoc = rich.doc;
          textRefused = rich.problems.length > 0;
          pos = close === -1 ? text.length : close + '</Text>'.length;
          consumedClose = true;
        }
        if (
          type === 'text' &&
          dialect === 'agent' &&
          tag.kind !== 'open' &&
          options.fragment?.attributeText &&
          Object.keys(textLiterals).length > 0 &&
          hasTextRun(options.fragment.attributeText)
        ) {
          const updated = withTextRunValues(
            options.fragment.attributeText,
            textLiterals,
            dialect,
          );
          for (const problem of updated.problems)
            report('syntax', problem.message, tag.start, {
              nodeId: str(tag, 'id'),
            });
          attributeText = updated.doc;
        }
        if (
          Object.keys(textLiterals).length > 0 &&
          !attributeText &&
          !textRefused &&
          (textDoc === null || !hasTextRun(textDoc))
        ) {
          const refusal = textLiteralsWithoutRuns(textLiterals);
          report('invalid-attr', refusal.error, tag.start, {
            nodeId: str(tag, 'id'),
            attr: refusal.attr,
            expected: refusal.expected,
            got: refusal.got,
          });
        }
        const id = addNode(nodeTag, type, textDoc, textBindings);
        if (id !== null && textSpacing !== undefined) textSpacingIds.add(id);
        if (tag.kind === 'open' && !consumedClose) {
          if (id !== null) {
            const node = nodes.get(id)!;
            stack.push({
              kind: 'node',
              tag: tag.name,
              rejected: false,
              pageId: node.pageId,
              nodeId: id,
            });
          } else {
            stack.push({ kind: 'node', tag: tag.name, rejected: true });
          }
        }
      }
    }
  }

  for (let i = stack.length - 1; i >= floor; i -= 1) {
    const frame = stack[i]!;
    if (lenient && frame.kind === 'crystal') continue;
    reportUnclosed(frame, text.length);
  }

  const doc: CrystalDocument = {
    version: 1,
    baseFontSize,
    nodes,
    childOrder,
    tokenSets: options.fragment ? [] : tokenSets,
    themeGroups: options.fragment ? [] : themeGroups,
    programs: options.fragment ? new Map() : programsById(programs),
    pages: options.fragment ? [] : pages,
  };
  if (agentComponents.length > 0) {
    // Parsed nodes first, then the documents the writer read.
    const lookup: ComponentLookup = {
      node: (id) => nodes.get(id) ?? sourceNode(id),
      children: (node) => {
        const key = parentKey(node.pageId, node.id);
        const parsed =
          nodes.get(node.id) === node ? childOrder.get(key) : undefined;
        if (parsed)
          return parsed.flatMap((id) => {
            const child = nodes.get(id);
            return child ? [child] : [];
          });
        for (const source of options.sourceDocuments ?? []) {
          if (source.nodes.get(node.id) !== node) continue;
          return (source.childOrder.get(key) ?? []).flatMap((id) => {
            const child = source.nodes.get(id);
            return child ? [child] : [];
          });
        }
        return [];
      },
    };
    const ordered = [
      ...agentComponents.filter((entry) => entry.tag === 'ComponentSet'),
      ...agentComponents.filter((entry) => entry.tag === 'Instance'),
    ];
    for (const entry of ordered) {
      const node = nodes.get(entry.id);
      if (!node) continue;
      if (entry.tag === 'ComponentSet') {
        const attrs = deriveDefaultVariant(node, lookup);
        if (attrs !== node.attrs) nodes.set(entry.id, { ...node, attrs });
        continue;
      }
      const lowered = lowerInstanceAttrs(
        node.attrs,
        entry.extra,
        lookup,
        sourceNode(entry.id),
      );
      for (const error of lowered.errors)
        report(error.code ?? 'invalid-attr', error.message, entry.position, {
          nodeId: entry.id,
          attr: error.attr,
          ...(error.expected === undefined ? {} : { expected: error.expected }),
          ...(error.got === undefined ? {} : { got: error.got }),
        });
      nodes.set(entry.id, { ...node, attrs: lowered.attrs });
    }
  }
  if (compositeNodes.size > 0) {
    let context: ReturnType<typeof createTextTokenContext> | undefined;
    try {
      context = createTextTokenContext(
        doc,
        options.sourceDocuments,
        inFragment,
      );
      for (const [id, deferred] of compositeNodes) {
        const current = nodes.get(id);
        if (!current) continue;
        const fallback = sourceNode(id);
        const composite = lowerCompositeReferences({
          node: { ...current, attrs: { ...current.attrs, ...deferred.attrs } },
          fallback,
          tokenSnapshot: context.forNode(current),
          baseFontSize: tokenBaseFontSize(),
        });
        const lowered = lowerInlineReferences(
          composite.node.attrs,
          fallback?.attrs,
        );
        for (const error of [...composite.errors, ...lowered.errors])
          report('syntax', error.message, deferred.position, {
            nodeId: id,
            attr: error.attr,
          });
        // Agent dialect: stroke attributes written beside a stroke Token apply to the stroke
        // it lowered to, and the lowered values are reconciled with source only now.
        let loweredAttrs = deferred.afterLowering
          ? deferred.afterLowering(lowered.attrs)
          : lowered.attrs;
        if (deferred.spelled)
          loweredAttrs = reconcileWithSource(
            current.type,
            loweredAttrs,
            fallback,
            undefined,
            deferred.spelled,
          );
        let node = { ...composite.node, attrs: loweredAttrs };
        const spacingRefusal = textSpacingIds.has(id)
          ? paragraphSpacingBoundByStyle(node.attrs, deferred.attrs.typography)
          : null;
        if (spacingRefusal)
          report('invalid-attr', spacingRefusal.error, deferred.position, {
            nodeId: id,
            attr: TEXT_PARAGRAPH_SPACING_ATTR,
            expected: spacingRefusal.expected,
            got: spacingRefusal.got,
          });
        // The style's fields as lowered, before a plain value takes one over.
        const fields = styleFields(node.attrs);
        const overrides = textOverrides.get(id);
        if (overrides) {
          const taken = overrideTypographyFields(node, overrides, dialect);
          node = {
            ...node,
            attrs: taken.attrs as CrystalAttrs,
            text: taken.text,
          };
          detached.push(...taken.detached);
          for (const problem of taken.problems)
            report('syntax', problem.message, deferred.position, {
              nodeId: id,
            });
          for (const field of overriddenFields(overrides)) fields.add(field);
        }
        // Lowering put the style on every run; a run's own value (`<span weight={600}>`, `<b>`)
        // stays that run's, and the field it overrides no longer follows the style.
        if ('typography' in deferred.attrs) {
          const kept = keepRunTypography(node, current.text, fields);
          node = {
            ...node,
            attrs: kept.attrs as CrystalAttrs,
            text: kept.text,
          };
          detached.push(...kept.detached);
        }
        for (const error of componentsFromAttrs(
          node.type,
          node.attrs,
          node.text,
        ).diagnostics)
          report('invalid-attr', error.message, deferred.position, {
            nodeId: id,
            attr: error.attr,
          });
        nodes.set(id, node);
      }
    } catch (error) {
      report(
        'syntax',
        `cannot prepare composite reference: ${error instanceof Error ? error.message : String(error)}`,
        [...compositeNodes.values()][0]!.position,
      );
    } finally {
      context?.dispose();
    }
  }
  for (const context of sizeTokens.values()) context.dispose();
  const ok = diagnostics.length === 0 || (lenient && produced > 0);
  return {
    doc,
    diagnostics,
    ok,
    ...(attributeText ? { attributeText } : {}),
    ...(ignored.length > 0 ? { ignored } : {}),
    ...(detached.length > 0 ? { detached } : {}),
  };
}
