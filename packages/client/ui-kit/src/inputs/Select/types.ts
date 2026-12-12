/**
 * Option model for {@link Select}. A node is either a selectable leaf
 * (`{ value, label }`) or a group (`{ label, options }`) that nests further —
 * arbitrarily deep, unlike a native `<select>`'s single `<optgroup>` level.
 * Flat `SelectOption[]` is still valid (a tree of depth 0), so existing callers
 * pass their options unchanged.
 */

import type { ReactNode } from 'react';

export interface SelectOption {
  value: string;
  label: string;
  icon?: ReactNode;
  /** CSS color for the option's icon and label. */
  accent?: string;
}

export interface SelectGroup {
  /** Omit to group a note and options without a header or extra indentation. */
  label?: string;
  options: SelectNode[];
  /** A non-selectable explanatory line under the header — e.g. why the group
   *  is empty here, or a command chip. Not navigable and not part of typeahead. */
  note?: ReactNode;
}

export interface SelectSeparator {
  type: 'separator';
}

export type SelectNode = SelectOption | SelectGroup | SelectSeparator;

function isSelectSeparator(node: SelectNode): node is SelectSeparator {
  return 'type' in node && node.type === 'separator';
}

export function isSelectGroup(node: SelectNode): node is SelectGroup {
  return 'options' in node;
}

/** One entry in the flattened render sequence. Only leaves are navigable, so
 *  only they carry a sequential `navIndex`; `depth` drives indentation. */
export type SelectRenderItem =
  | { kind: 'separator'; depth: number; key: string }
  | { kind: 'group'; label: string; depth: number; key: string }
  | { kind: 'note'; text: ReactNode; depth: number; key: string }
  | (SelectOption & {
      kind: 'option';
      depth: number;
      navIndex: number;
      key: string;
    });

/**
 * Flatten the (possibly nested) option tree into a depth-first render sequence
 * plus the ordered leaf values + labels. Group headers are emitted inline
 * (non-navigable); each leaf gets the next `navIndex`, so `leafValues[navIndex]`
 * and `leafLabels[navIndex]` round-trip (the latter feeds keyboard typeahead).
 */
export function flattenSelect(nodes: SelectNode[]): {
  items: SelectRenderItem[];
  leafValues: string[];
  leafLabels: string[];
} {
  const items: SelectRenderItem[] = [];
  const leafValues: string[] = [];
  const leafLabels: string[] = [];

  const walk = (list: SelectNode[], depth: number, prefix: string): void => {
    list.forEach((node, i) => {
      const key = `${prefix}.${i}`;
      if (isSelectSeparator(node)) {
        items.push({ kind: 'separator', depth, key });
      } else if (isSelectGroup(node)) {
        const childDepth = node.label === undefined ? depth : depth + 1;
        if (node.label !== undefined)
          items.push({ kind: 'group', label: node.label, depth, key });
        if (node.note)
          items.push({
            kind: 'note',
            text: node.note,
            depth: childDepth,
            key: `${key}.note`,
          });
        walk(node.options, childDepth, key);
      } else {
        items.push({
          kind: 'option',
          value: node.value,
          label: node.label,
          icon: node.icon,
          accent: node.accent,
          depth,
          navIndex: leafValues.length,
          key,
        });
        leafValues.push(node.value);
        leafLabels.push(node.label);
      }
    });
  };

  walk(nodes, 0, '');
  return { items, leafValues, leafLabels };
}

/**
 * The `/`-joined breadcrumb (ancestor group labels + leaf label) of the leaf
 * whose value matches `value`, depth-first — so a nested selection reads
 * unambiguously on the closed trigger. Flat options → just the leaf label.
 * `undefined` when no leaf matches.
 */
export function findSelectPath(
  nodes: SelectNode[],
  value: string,
): string | undefined {
  const walk = (list: SelectNode[], trail: string[]): string | undefined => {
    for (const node of list) {
      if (isSelectSeparator(node)) continue;
      if (isSelectGroup(node)) {
        const found = walk(
          node.options,
          node.label === undefined ? trail : [...trail, node.label],
        );
        if (found !== undefined) return found;
      } else if (node.value === value) {
        return [...trail, node.label].join('/');
      }
    }
    return undefined;
  };
  return walk(nodes, []);
}
