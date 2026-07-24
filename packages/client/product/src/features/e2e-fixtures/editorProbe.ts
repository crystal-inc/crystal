import {
  DEFAULT_FONT_FAMILY,
  DEFAULT_FONT_WEIGHT,
  hasComponent,
  readPlainText,
  textFragmentToPmJson,
  textSchema,
  type BaseNode,
  type LetterSpacingValue,
  type LineHeightValue,
} from '@repo/engine/nodes';
import type { StrokeWeight } from '@repo/paint';
import type { Node as ProseMirrorNode } from 'prosemirror-model';
import { getCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { useActivePageStore } from '@/features/editor/core/stores/activePage';
import { useEditingStore } from '@/features/editor/core/stores/editing';
import { useSelectionStore } from '@/features/editor/core/stores/selection';
import { useViewportStore } from '@/features/editor/core/stores/viewport';

export type E2EProbeObservable<Value> =
  | Readonly<{ kind: 'value'; value: Value }>
  | Readonly<{ kind: 'mixed' }>;

export interface E2EProbeTransform {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly rotation: number;
  readonly flipHorizontal: boolean;
}

export interface E2EProbeText {
  readonly autoResize: 'fixed' | 'auto-height' | 'auto-width' | 'auto-both';
  readonly plainText: string;
  readonly fontFamily: E2EProbeObservable<string>;
  readonly fontWeight: E2EProbeObservable<number>;
  readonly fontSize: E2EProbeObservable<number>;
  readonly lineHeight: E2EProbeObservable<LineHeightValue>;
  readonly letterSpacing: E2EProbeObservable<LetterSpacingValue>;
  readonly horizontalAlign: E2EProbeObservable<
    'left' | 'center' | 'right' | 'justify'
  >;
  readonly verticalAlign: E2EProbeObservable<'top' | 'middle' | 'bottom'>;
}

type E2EProbeNodeType = BaseNode['type'];
type E2EProbeNonTextNodeType = Exclude<E2EProbeNodeType, 'text'>;

interface E2EProbeNodeBase {
  readonly id: string;
  readonly name: string;
  readonly parentId: string | null;
  readonly transform: E2EProbeTransform;
  readonly points?: readonly (readonly [number, number])[];
  readonly strokeWeight?: StrokeWeight;
}

export interface E2EProbeTextNode extends E2EProbeNodeBase {
  readonly type: 'text';
  readonly text: E2EProbeText;
}

export interface E2EProbeNonTextNode extends E2EProbeNodeBase {
  readonly type: E2EProbeNonTextNodeType;
  readonly text?: never;
}

export type E2EProbeNode = E2EProbeTextNode | E2EProbeNonTextNode;

export interface E2EEditorProbeSnapshot {
  readonly nodeCount: number;
  readonly nodes: readonly E2EProbeNode[];
  readonly selectedIds: readonly string[];
  readonly editingNodeId: string | null;
  readonly viewport: Readonly<{ x: number; y: number; scale: number }>;
  readonly application: Readonly<{
    innerWidth: number;
    innerHeight: number;
  }>;
  readonly stickyTextDefaults: null;
}

function compareIds(left: string, right: string): number {
  if (left < right) return -1;
  if (left > right) return 1;
  return 0;
}

const DEFAULT_LINE_HEIGHT = { unit: 'auto' } as const satisfies LineHeightValue;
const DEFAULT_LETTER_SPACING = {
  unit: 'px',
  value: 0,
} as const satisfies LetterSpacingValue;

function observable<Value>(
  values: readonly Value[],
  fallback: Value,
  equals: (left: Value, right: Value) => boolean = Object.is,
): E2EProbeObservable<Value> {
  const first = values[0] ?? fallback;
  for (let index = 1; index < values.length; index += 1) {
    const value = values[index];
    if (value === undefined || !equals(first, value)) return { kind: 'mixed' };
  }
  return { kind: 'value', value: first };
}

function equalLineHeight(
  left: LineHeightValue,
  right: LineHeightValue,
): boolean {
  if (left.unit !== right.unit) return false;
  if (left.unit === 'auto' || right.unit === 'auto') return true;
  return left.value === right.value;
}

function equalLetterSpacing(
  left: LetterSpacingValue,
  right: LetterSpacingValue,
): boolean {
  return left.unit === right.unit && left.value === right.value;
}

function lineHeightValue(value: unknown): LineHeightValue | null {
  if (typeof value !== 'object' || value === null) return null;
  const candidate = value as { unit?: unknown; value?: unknown };
  if (candidate.unit === 'auto') return DEFAULT_LINE_HEIGHT;
  if (
    (candidate.unit === 'px' || candidate.unit === 'percent') &&
    typeof candidate.value === 'number' &&
    Number.isFinite(candidate.value)
  ) {
    return { unit: candidate.unit, value: candidate.value };
  }
  return null;
}

function letterSpacingValue(value: unknown): LetterSpacingValue | null {
  if (typeof value !== 'object' || value === null) return null;
  const candidate = value as { unit?: unknown; value?: unknown };
  if (
    (candidate.unit === 'px' || candidate.unit === 'percent') &&
    typeof candidate.value === 'number' &&
    Number.isFinite(candidate.value)
  ) {
    return { unit: candidate.unit, value: candidate.value };
  }
  return null;
}

function horizontalAlignValue(
  value: unknown,
): 'left' | 'center' | 'right' | 'justify' {
  if (value === 'center' || value === 'right' || value === 'justify') {
    return value;
  }
  return 'left';
}

function markValue(node: ProseMirrorNode, name: string): unknown {
  const mark = node.marks.find((candidate) => candidate.type.name === name);
  return mark?.attrs.value;
}

function buildTextProbe(node: BaseNode): E2EProbeText {
  if (!hasComponent(node, 'text')) {
    throw new Error(
      `E2E editor probe text node ${JSON.stringify(node.id)} is missing its text component`,
    );
  }
  const fontFamilies: string[] = [];
  const fontWeights: number[] = [];
  const fontSizes: number[] = [];
  const lineHeights: LineHeightValue[] = [];
  const letterSpacings: LetterSpacingValue[] = [];
  const horizontalAlignments: Array<'left' | 'center' | 'right' | 'justify'> =
    [];

  try {
    const doc = textSchema.nodeFromJSON(
      textFragmentToPmJson(node.components.text.doc),
    );
    doc.descendants((child) => {
      if (child.type === textSchema.nodes.paragraph) {
        horizontalAlignments.push(
          horizontalAlignValue(child.attrs.textAlign as unknown),
        );
      }
      if (child.type !== textSchema.nodes.text) return;

      const family = markValue(child, 'fontFamily');
      fontFamilies.push(
        typeof family === 'string' && family.length > 0
          ? family
          : DEFAULT_FONT_FAMILY,
      );
      const weight = markValue(child, 'fontWeight');
      fontWeights.push(
        typeof weight === 'number' && Number.isFinite(weight)
          ? weight
          : DEFAULT_FONT_WEIGHT,
      );
      const size = markValue(child, 'fontSize');
      fontSizes.push(
        typeof size === 'number' && Number.isFinite(size) ? size : 16,
      );
      lineHeights.push(
        lineHeightValue(markValue(child, 'lineHeight')) ?? DEFAULT_LINE_HEIGHT,
      );
      letterSpacings.push(
        letterSpacingValue(markValue(child, 'letterSpacing')) ??
          DEFAULT_LETTER_SPACING,
      );
    });
  } catch {
    // Keep the probe total for malformed text: the renderer/property panel use
    // the same canonical defaults rather than exposing CRDT/parser internals.
  }

  const text = node.components.text;
  return {
    autoResize: text.autoResize,
    plainText: readPlainText(text.doc),
    fontFamily: observable(fontFamilies, DEFAULT_FONT_FAMILY),
    fontWeight: observable(fontWeights, DEFAULT_FONT_WEIGHT),
    fontSize: observable(fontSizes, 16),
    lineHeight: observable(lineHeights, DEFAULT_LINE_HEIGHT, equalLineHeight),
    letterSpacing: observable(
      letterSpacings,
      DEFAULT_LETTER_SPACING,
      equalLetterSpacing,
    ),
    horizontalAlign: observable(horizontalAlignments, 'left'),
    verticalAlign: {
      kind: 'value',
      value: text.verticalAlign,
    },
  };
}

function copyStrokeWeight(weight: StrokeWeight): StrokeWeight {
  if (weight.kind === 'uniform') {
    return { kind: 'uniform', value: weight.value };
  }
  return {
    kind: 'per-side',
    values: {
      top: weight.values.top,
      right: weight.values.right,
      bottom: weight.values.bottom,
      left: weight.values.left,
    },
  };
}

function buildNodeProbe(node: BaseNode): E2EProbeNode {
  const transform = node.components.transform;
  const visibleStroke = hasComponent(node, 'strokes')
    ? node.components.strokes.strokes.find((stroke) => stroke.visible)
    : undefined;
  const hasTextComponent = hasComponent(node, 'text');
  if (node.type === 'text' && !hasTextComponent) {
    throw new Error(
      `E2E editor probe text node ${JSON.stringify(node.id)} is missing its text component`,
    );
  }
  if (node.type !== 'text' && hasTextComponent) {
    throw new Error(
      `E2E editor probe non-text node ${JSON.stringify(node.id)} of type ${JSON.stringify(node.type)} unexpectedly has a text component`,
    );
  }
  const common = {
    id: node.id,
    name: node.name,
    parentId: node.parentId,
    transform: {
      x: transform.x,
      y: transform.y,
      width: transform.width,
      height: transform.height,
      rotation: transform.rotation,
      flipHorizontal: transform.flipHorizontal ?? false,
    },
    ...(hasComponent(node, 'points')
      ? {
          points: node.components.points.points.map(
            ([x, y]) => [x, y] as const,
          ),
        }
      : {}),
    ...(visibleStroke
      ? { strokeWeight: copyStrokeWeight(visibleStroke.weight) }
      : {}),
  };
  if (node.type === 'text') {
    return {
      ...common,
      type: node.type,
      text: buildTextProbe(node),
    };
  }
  return { ...common, type: node.type };
}

/**
 * One synchronous, read-only view of the mounted editor. This deliberately
 * performs no subscriptions, commands, mutations, or arbitrary store exposure.
 */
export function buildE2EEditorProbeSnapshot(): E2EEditorProbeSnapshot {
  const doc = getCurrentDoc();
  const activePageId = useActivePageStore.getState().activePageId;
  const page =
    (activePageId ? doc?.getPage(activePageId) : undefined) ??
    doc?.getPages()[0];
  const nodes = [...(page?.sceneGraph.getAllNodes().values() ?? [])]
    .sort((left, right) => compareIds(left.id, right.id))
    .map(buildNodeProbe);
  const viewport = useViewportStore.getState();

  return {
    nodeCount: nodes.length,
    nodes,
    selectedIds: [...useSelectionStore.getState().selectedIds].sort(compareIds),
    editingNodeId: useEditingStore.getState().nodeId,
    viewport: {
      x: viewport.x,
      y: viewport.y,
      scale: viewport.scale,
    },
    application: {
      innerWidth: globalThis.innerWidth,
      innerHeight: globalThis.innerHeight,
    },
    stickyTextDefaults: null,
  };
}
