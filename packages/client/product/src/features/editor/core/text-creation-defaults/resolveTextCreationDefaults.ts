import type { Mark, Node as PMNode } from 'prosemirror-model';
import type { EditorState } from 'prosemirror-state';
import {
  DEFAULT_TEXT_CREATION_DEFAULTS,
  canonicalizeTextFontSize,
  canonicalizeTextFontWeight,
  textFragmentToPmJson,
  textSchema,
  type BaseNode,
  type LetterSpacingValue,
  type LineHeightValue,
  type NodeId,
  type TextCreationDefaults,
} from '@repo/engine/nodes';
import {
  letterSpacingValuesEqual,
  lineHeightValuesEqual,
  readTextMarkSources,
  resolveTextParagraphAt,
  walkTextRuns,
  type TextMarkSource,
  type TextNodeReadMode,
} from '@/features/editor/core/text-creation-defaults/textValueReader';

export type TextCreationDefaultsResolution =
  | { status: 'resolved'; value: TextCreationDefaults }
  | { status: 'mixed' }
  | { status: 'unresolvable' }
  | { status: 'not-text' };

export interface ActiveTextEditorSource {
  readonly nodeId: NodeId;
  readonly state: EditorState;
}

export interface ResolveTextCreationDefaultsInput {
  readonly nodes: readonly BaseNode[];
  readonly activeEditor?: ActiveTextEditorSource;
  readonly isVariableResolvable?: (reference: string) => boolean;
}

interface Provenanced<T> {
  readonly value: T;
  readonly variableRef: string | null;
}

interface Candidate {
  readonly fontFamily: Provenanced<string>;
  readonly fontWeight: Provenanced<number>;
  readonly fontSize: Provenanced<number>;
  readonly lineHeight: Provenanced<LineHeightValue>;
  readonly letterSpacing: Provenanced<LetterSpacingValue>;
  readonly horizontalAlignment: TextCreationDefaults['horizontalAlignment'];
  readonly verticalAlignment: TextCreationDefaults['verticalAlignment'];
}

type CandidateResult =
  | { status: 'resolved'; value: Candidate }
  | { status: 'unresolvable' };

function sourceFor(
  sources: ReadonlyMap<string, TextMarkSource>,
  key: string,
  fallback: unknown,
  isVariableResolvable: ResolveTextCreationDefaultsInput['isVariableResolvable'],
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

function isLineHeightValue(value: unknown): value is LineHeightValue {
  if (
    typeof value !== 'object' ||
    value === null ||
    Array.isArray(value)
  ) {
    return false;
  }
  const candidate = value as {
    readonly unit?: unknown;
    readonly value?: unknown;
  };
  if (candidate.unit === 'auto') return Object.keys(candidate).length === 1;
  return (
    (candidate.unit === 'px' || candidate.unit === 'percent') &&
    typeof candidate.value === 'number' &&
    Number.isFinite(candidate.value) &&
    Object.keys(candidate).length === 2
  );
}

function isLetterSpacingValue(value: unknown): value is LetterSpacingValue {
  if (
    typeof value !== 'object' ||
    value === null ||
    Array.isArray(value)
  ) {
    return false;
  }
  const candidate = value as {
    readonly unit?: unknown;
    readonly value?: unknown;
  };
  return (
    (candidate.unit === 'px' || candidate.unit === 'percent') &&
    typeof candidate.value === 'number' &&
    Number.isFinite(candidate.value) &&
    Object.keys(candidate).length === 2
  );
}

function buildCandidate(
  marks: readonly Mark[],
  horizontalAlignment: unknown,
  verticalAlignment: unknown,
  isVariableResolvable: ResolveTextCreationDefaultsInput['isVariableResolvable'],
): CandidateResult {
  if (
    horizontalAlignment !== 'left' &&
    horizontalAlignment !== 'center' &&
    horizontalAlignment !== 'right'
  ) {
    return { status: 'unresolvable' };
  }
  if (
    verticalAlignment !== 'top' &&
    verticalAlignment !== 'middle' &&
    verticalAlignment !== 'bottom'
  ) {
    return { status: 'unresolvable' };
  }

  const sources = readTextMarkSources(marks);
  const fontFamily = sourceFor(
    sources,
    'fontFamily',
    DEFAULT_TEXT_CREATION_DEFAULTS.fontFamily,
    isVariableResolvable,
  );
  const fontWeight = sourceFor(
    sources,
    'fontWeight',
    DEFAULT_TEXT_CREATION_DEFAULTS.fontWeight,
    isVariableResolvable,
  );
  const fontSize = sourceFor(
    sources,
    'fontSize',
    DEFAULT_TEXT_CREATION_DEFAULTS.fontSize,
    isVariableResolvable,
  );
  const lineHeight = sourceFor(
    sources,
    'lineHeight',
    DEFAULT_TEXT_CREATION_DEFAULTS.lineHeight,
    isVariableResolvable,
  );
  const letterSpacing = sourceFor(
    sources,
    'letterSpacing',
    DEFAULT_TEXT_CREATION_DEFAULTS.letterSpacing,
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

  if (
    typeof fontFamily.value !== 'string' ||
    fontFamily.value.trim().length === 0
  ) {
    return { status: 'unresolvable' };
  }
  if (
    typeof fontWeight.value !== 'number' &&
    typeof fontWeight.value !== 'string'
  ) {
    return { status: 'unresolvable' };
  }
  const canonicalWeight = canonicalizeTextFontWeight(fontWeight.value);
  if (canonicalWeight === null) return { status: 'unresolvable' };

  const canonicalSize = canonicalizeTextFontSize(fontSize.value);
  if (
    canonicalSize === null ||
    canonicalSize !== fontSize.value
  ) {
    return { status: 'unresolvable' };
  }
  if (!isLineHeightValue(lineHeight.value)) {
    return { status: 'unresolvable' };
  }
  if (!isLetterSpacingValue(letterSpacing.value)) {
    return { status: 'unresolvable' };
  }

  return {
    status: 'resolved',
    value: {
      fontFamily: {
        value: fontFamily.value,
        variableRef: fontFamily.variableRef,
      },
      fontWeight: {
        value: canonicalWeight,
        variableRef: fontWeight.variableRef,
      },
      fontSize: {
        value: canonicalSize,
        variableRef: fontSize.variableRef,
      },
      lineHeight: {
        value: lineHeight.value,
        variableRef: lineHeight.variableRef,
      },
      letterSpacing: {
        value: letterSpacing.value,
        variableRef: letterSpacing.variableRef,
      },
      horizontalAlignment,
      verticalAlignment,
    },
  };
}

function provenancedEqual<T>(
  left: Provenanced<T>,
  right: Provenanced<T>,
  equal: (left: T, right: T) => boolean = Object.is,
): boolean {
  return (
    left.variableRef === right.variableRef &&
    equal(left.value, right.value)
  );
}

function candidatesEqual(left: Candidate, right: Candidate): boolean {
  return (
    provenancedEqual(left.fontFamily, right.fontFamily) &&
    provenancedEqual(left.fontWeight, right.fontWeight) &&
    provenancedEqual(left.fontSize, right.fontSize) &&
    provenancedEqual(
      left.lineHeight,
      right.lineHeight,
      lineHeightValuesEqual,
    ) &&
    provenancedEqual(
      left.letterSpacing,
      right.letterSpacing,
      letterSpacingValuesEqual,
    ) &&
    left.horizontalAlignment === right.horizontalAlignment &&
    left.verticalAlignment === right.verticalAlignment
  );
}

function rawDefaults(candidate: Candidate): TextCreationDefaults {
  return {
    fontFamily: candidate.fontFamily.value,
    fontWeight: candidate.fontWeight.value,
    fontSize: candidate.fontSize.value,
    lineHeight: candidate.lineHeight.value,
    letterSpacing: candidate.letterSpacing.value,
    horizontalAlignment: candidate.horizontalAlignment,
    verticalAlignment: candidate.verticalAlignment,
  };
}

function paragraphAlignmentAt(doc: PMNode, pos: number): unknown {
  return resolveTextParagraphAt(doc, pos)?.attrs.textAlign;
}

function cursorMarks(state: EditorState): readonly Mark[] {
  const selection = state.selection;
  const resolved = selection.$from;
  const documentHasText = state.doc.textContent.length > 0;

  if (documentHasText) {
    if (resolved.nodeBefore?.isText) return resolved.nodeBefore.marks;
    if (resolved.nodeAfter?.isText) return resolved.nodeAfter.marks;
  }

  return state.storedMarks ?? resolved.marks();
}

export function resolveTextCreationDefaults({
  nodes,
  activeEditor,
  isVariableResolvable,
}: ResolveTextCreationDefaultsInput): TextCreationDefaultsResolution {
  const textNodes = nodes.filter(
    (node): node is BaseNode & {
      components: BaseNode['components'] & {
        text: NonNullable<BaseNode['components']['text']>;
      };
    } => node.components.text !== undefined,
  );
  if (textNodes.length === 0) return { status: 'not-text' };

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
          cursorMarks(state),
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
  return { status: 'resolved', value: rawDefaults(accepted) };
}
