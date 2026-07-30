import type { Mark, Node as PMNode } from 'prosemirror-model';
import type { EditorState } from 'prosemirror-state';
import {
  DEFAULT_TEXT_CREATION_PROPERTIES,
  TEXT_CREATION_PROPERTY_FIELDS,
  TEXT_CREATION_PROPERTY_FIELD_CONFIG,
  textFragmentToPmJson,
  textSchema,
  type BaseNode,
  type NodeId,
  type TextCreationPropertyField,
  type TextCreationProperties,
} from '@repo/engine/nodes';
import {
  readTextMarkSources,
  resolveActiveTextEditorMarks,
  resolveTextParagraphAt,
  walkTextRuns,
  type TextMarkSource,
  type TextNodeReadMode,
} from '@/features/editor/core/text-creation-properties/textValueReader';

export type TextCreationPropertiesResolution =
  | { status: 'resolved'; value: TextCreationProperties }
  | { status: 'mixed' }
  | { status: 'unresolvable' }
  | { status: 'unsupported' };

export interface ActiveTextEditorSource {
  readonly nodeId: NodeId;
  readonly state: EditorState;
}

export interface ResolveTextCreationPropertiesInput {
  readonly nodes: readonly BaseNode[];
  readonly activeEditor?: ActiveTextEditorSource;
  readonly isVariableResolvable?: (reference: string) => boolean;
}

interface Candidate {
  readonly value: TextCreationProperties;
  readonly variableRefs: Readonly<
    Record<TextCreationPropertyField, string | null>
  >;
}

type CandidateResult =
  | { status: 'resolved'; value: Candidate }
  | { status: 'unresolvable' };

function sourceFor(
  sources: ReadonlyMap<string, TextMarkSource>,
  key: string,
  fallback: unknown,
  isVariableResolvable: ResolveTextCreationPropertiesInput['isVariableResolvable'],
): { readonly value: unknown; readonly variableRef: string | null } | null {
  const source = sources.get(key);
  const variableRef = source?.variableRef ?? null;
  if (variableRef !== null) {
    try {
      if (isVariableResolvable?.(variableRef) !== true) return null;
    } catch {
      return null;
    }
  }
  return {
    value: source?.value ?? fallback,
    variableRef,
  };
}

function buildCandidate(
  marks: readonly Mark[],
  horizontalAlignment: unknown,
  verticalAlignment: unknown,
  isVariableResolvable: ResolveTextCreationPropertiesInput['isVariableResolvable'],
): CandidateResult {
  const parsedHorizontalAlignment =
    TEXT_CREATION_PROPERTY_FIELD_CONFIG.horizontalAlignment.parse(
      horizontalAlignment,
    );
  const parsedVerticalAlignment =
    TEXT_CREATION_PROPERTY_FIELD_CONFIG.verticalAlignment.parse(
      verticalAlignment,
    );
  if (parsedHorizontalAlignment === null || parsedVerticalAlignment === null) {
    return { status: 'unresolvable' };
  }

  const sources = readTextMarkSources(marks);
  const fontFamily = sourceFor(
    sources,
    'fontFamily',
    DEFAULT_TEXT_CREATION_PROPERTIES.fontFamily,
    isVariableResolvable,
  );
  const fontWeight = sourceFor(
    sources,
    'fontWeight',
    DEFAULT_TEXT_CREATION_PROPERTIES.fontWeight,
    isVariableResolvable,
  );
  const fontSize = sourceFor(
    sources,
    'fontSize',
    DEFAULT_TEXT_CREATION_PROPERTIES.fontSize,
    isVariableResolvable,
  );
  const lineHeight = sourceFor(
    sources,
    'lineHeight',
    DEFAULT_TEXT_CREATION_PROPERTIES.lineHeight,
    isVariableResolvable,
  );
  const letterSpacing = sourceFor(
    sources,
    'letterSpacing',
    DEFAULT_TEXT_CREATION_PROPERTIES.letterSpacing,
    isVariableResolvable,
  );
  if (
    !fontFamily ||
    !fontWeight ||
    !fontSize ||
    !lineHeight ||
    !letterSpacing
  ) {
    return { status: 'unresolvable' };
  }

  const parsedFontFamily = TEXT_CREATION_PROPERTY_FIELD_CONFIG.fontFamily.parse(
    fontFamily.value,
  );
  const parsedFontWeight = TEXT_CREATION_PROPERTY_FIELD_CONFIG.fontWeight.parse(
    fontWeight.value,
  );
  const parsedFontSize = TEXT_CREATION_PROPERTY_FIELD_CONFIG.fontSize.parse(
    fontSize.value,
  );
  const parsedLineHeight = TEXT_CREATION_PROPERTY_FIELD_CONFIG.lineHeight.parse(
    lineHeight.value,
  );
  const parsedLetterSpacing =
    TEXT_CREATION_PROPERTY_FIELD_CONFIG.letterSpacing.parse(
      letterSpacing.value,
    );
  if (
    parsedFontFamily === null ||
    parsedFontWeight === null ||
    parsedFontSize === null ||
    parsedLineHeight === null ||
    parsedLetterSpacing === null
  ) {
    return { status: 'unresolvable' };
  }

  return {
    status: 'resolved',
    value: {
      value: {
        fontFamily: parsedFontFamily,
        fontWeight: parsedFontWeight,
        fontSize: parsedFontSize,
        lineHeight: parsedLineHeight,
        letterSpacing: parsedLetterSpacing,
        horizontalAlignment: parsedHorizontalAlignment,
        verticalAlignment: parsedVerticalAlignment,
      },
      variableRefs: {
        fontFamily: fontFamily.variableRef,
        fontWeight: fontWeight.variableRef,
        fontSize: fontSize.variableRef,
        lineHeight: lineHeight.variableRef,
        letterSpacing: letterSpacing.variableRef,
        horizontalAlignment: null,
        verticalAlignment: null,
      },
    },
  };
}

function candidatesEqual(left: Candidate, right: Candidate): boolean {
  return TEXT_CREATION_PROPERTY_FIELDS.every(
    (field) =>
      left.variableRefs[field] === right.variableRefs[field] &&
      TEXT_CREATION_PROPERTY_FIELD_CONFIG[field].equals(
        left.value[field],
        right.value[field],
      ),
  );
}

function resolvedProperties(candidate: Candidate): TextCreationProperties {
  return candidate.value;
}

function paragraphAlignmentAt(doc: PMNode, pos: number): unknown {
  return resolveTextParagraphAt(doc, pos)?.attrs.textAlign;
}

export function resolveTextCreationProperties({
  nodes,
  activeEditor,
  isVariableResolvable,
}: ResolveTextCreationPropertiesInput): TextCreationPropertiesResolution {
  const textNodes = nodes.filter(
    (
      node,
    ): node is BaseNode & {
      components: BaseNode['components'] & {
        text: NonNullable<BaseNode['components']['text']>;
      };
    } => node.components.text !== undefined,
  );
  if (textNodes.length === 0) return { status: 'unsupported' };

  let accepted: Candidate | null = null;
  let failure: 'mixed' | 'unresolvable' | null = null;

  const accept = (
    marks: readonly Mark[],
    horizontalAlignment: unknown,
    verticalAlignment: unknown,
  ) => {
    if (failure) return;
    const candidate = buildCandidate(
      marks,
      horizontalAlignment,
      verticalAlignment,
      isVariableResolvable,
    );
    if (candidate.status === 'unresolvable') {
      failure = 'unresolvable';
      return;
    }
    if (accepted === null) {
      accepted = candidate.value;
      return;
    }
    if (!candidatesEqual(accepted, candidate.value)) failure = 'mixed';
  };

  const scanDocument = (
    node: (typeof textNodes)[number],
    doc: PMNode,
    mode: TextNodeReadMode,
  ) => {
    let visitedRun = false;
    walkTextRuns(doc, mode, (marks, pos) => {
      if (failure) return;
      visitedRun = true;
      accept(
        marks,
        paragraphAlignmentAt(doc, pos + 1),
        node.components.text.verticalAlign,
      );
    });

    if (!visitedRun && !failure) {
      const position =
        mode.kind === 'cursor'
          ? mode.pos
          : mode.kind === 'range'
            ? mode.from
            : 1;
      accept(
        [],
        paragraphAlignmentAt(doc, position),
        node.components.text.verticalAlign,
      );
    }
  };

  for (const node of textNodes) {
    if (failure) break;

    if (activeEditor?.nodeId === node.id) {
      const { state } = activeEditor;
      if (state.selection.empty) {
        accept(
          resolveActiveTextEditorMarks(state),
          state.selection.$from.parent.attrs.textAlign,
          node.components.text.verticalAlign,
        );
      } else {
        scanDocument(node, state.doc, {
          kind: 'range',
          from: state.selection.from,
          to: state.selection.to,
        });
      }
      continue;
    }

    let doc: PMNode;
    try {
      doc = textSchema.nodeFromJSON(
        textFragmentToPmJson(node.components.text.doc),
      );
    } catch {
      failure = 'unresolvable';
      break;
    }
    scanDocument(node, doc, { kind: 'whole' });
  }

  if (failure) return { status: failure };
  if (accepted === null) return { status: 'unresolvable' };
  return { status: 'resolved', value: resolvedProperties(accepted) };
}
