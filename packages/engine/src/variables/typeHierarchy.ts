import { DIMENSION_SUBTYPES } from './helpers';
import type { VariableType } from './types';

/** General "umbrella" types → the set of specific types they are an ancestor of. */
export const GENERAL_TYPE_CHILDREN: Readonly<
  Record<string, ReadonlySet<string>>
> = {
  number: new Set<string>([...DIMENSION_SUBTYPES, 'opacity']),
};

/**
 * True when `general` is an umbrella type that subsumes the more specific
 * `specific` type — e.g. a general `number` is an ancestor of `sizing`,
 * `spacing`, `opacity`, etc. A type is never its own ancestor.
 */
export function isGeneralAncestorOf(
  general: string,
  specific: string,
): boolean {
  return GENERAL_TYPE_CHILDREN[general]?.has(specific) ?? false;
}

/** True when two variable types belong to the same reference-compatible family. */
export function areVariableReferenceTypesCompatible(
  referenced: VariableType,
  expected: VariableType,
): boolean {
  if (referenced === expected) return true;
  return Object.entries(GENERAL_TYPE_CHILDREN).some(
    ([general, children]) =>
      (referenced === general || children.has(referenced)) &&
      (expected === general || children.has(expected)),
  );
}

// --- Create-funnel vocabulary ---
//
// The variable-create flow funnels a designer through TWO levels: first pick a
// GENERAL type (the broad bucket), then optionally / mandatorily SPECIALIZE to
// a concrete stored type. The 22 concrete `VariableType`s are unchanged — this
// table only reorganizes them for CREATION.
//
// Three kinds:
//   - `leaf`     — selectable, no specialize step. `defaultType` is the stored
//                  type (Color, Boolean, Asset, String).
//   - `umbrella` — may stay general OR specialize. Unspecialized ⇒ `defaultType`
//                  is stored; specialized ⇒ the chosen child type is stored
//                  (Number → numeric children).
//   - `grouping` — no generic value of its own; picking REQUIRES a child.
//                  `defaultType` is null and Save is gated until a child is
//                  chosen (Combination → typography/boxShadow/border;
//                  Option → text case / decoration / font family / weight).

export type GeneralTypeKind = 'umbrella' | 'grouping' | 'leaf';

export interface GeneralTypeChild {
  type: VariableType;
  label: string;
}

export interface GeneralTypeOption {
  /** Stable chooser key. */
  general: string;
  /** Display label in the create chooser. */
  label: string;
  kind: GeneralTypeKind;
  /**
   * Stored `VariableType` when the option is left unspecialized. `null` for
   * groupings — a child MUST be chosen before the variable can be saved.
   */
  defaultType: VariableType | null;
  /** Specialization choices. Empty for leaves. */
  children: readonly GeneralTypeChild[];
}

export const GENERAL_TYPE_OPTIONS: readonly GeneralTypeOption[] = [
  {
    general: 'color',
    label: 'Color',
    kind: 'leaf',
    defaultType: 'color',
    children: [],
  },
  {
    general: 'number',
    label: 'Number',
    kind: 'umbrella',
    defaultType: 'number',
    children: [
      { type: 'sizing', label: 'Sizing' },
      { type: 'spacing', label: 'Spacing' },
      { type: 'borderRadius', label: 'Border radius' },
      { type: 'borderWidth', label: 'Border width' },
      { type: 'fontSize', label: 'Font size' },
      { type: 'lineHeight', label: 'Line height' },
      { type: 'letterSpacing', label: 'Letter spacing' },
      { type: 'paragraphSpacing', label: 'Paragraph spacing' },
      { type: 'paragraphIndent', label: 'Paragraph indent' },
      { type: 'opacity', label: 'Opacity' },
    ],
  },
  {
    general: 'boolean',
    label: 'Boolean',
    kind: 'leaf',
    defaultType: 'boolean',
    children: [],
  },
  {
    general: 'combination',
    label: 'Combination',
    kind: 'grouping',
    defaultType: null,
    children: [
      { type: 'typography', label: 'Typography' },
      { type: 'boxShadow', label: 'Box shadow' },
      { type: 'border', label: 'Border' },
    ],
  },
  {
    general: 'option',
    label: 'Option',
    kind: 'grouping',
    defaultType: null,
    children: [
      { type: 'textCase', label: 'Text case' },
      { type: 'textDecoration', label: 'Text decoration' },
      { type: 'fontFamily', label: 'Font family' },
      { type: 'fontWeight', label: 'Font weight' },
    ],
  },
  {
    general: 'asset',
    label: 'Asset',
    kind: 'leaf',
    defaultType: 'asset',
    children: [],
  },
  {
    general: 'string',
    label: 'String',
    kind: 'leaf',
    defaultType: 'string',
    children: [],
  },
];
