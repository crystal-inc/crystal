import { listPrefixFor } from '../listRendering';
import type { Block } from './collectParagraphs';

export interface ListInfo {
  prefix: { glyph: string; indent: number };
  indent: number;
  listSpacing: number;
  isFirstItemInList: boolean;
}

/**
 * Resolve list-prefix glyph, indent, and spacing for a paragraph's ancestor
 * chain. Returns `null` when the paragraph isn't inside a list, or when the
 * list type has no prefix glyph for the current level.
 */
export function computeListInfo(ancestors: Block[]): ListInfo | null {
  const parentListItem = [...ancestors]
    .reverse()
    .find((a) => a.type === 'list_item');
  const parentList = [...ancestors]
    .reverse()
    .find((a) => a.type === 'bullet_list' || a.type === 'ordered_list');
  if (!parentListItem || !parentList) return null;

  const siblings = parentList.content ?? [];
  const itemIndex = siblings.indexOf(parentListItem);
  const level =
    ancestors.filter(
      (a) => a.type === 'bullet_list' || a.type === 'ordered_list',
    ).length - 1;

  const prefix = listPrefixFor({
    listType: parentList.type === 'bullet_list' ? 'bullet' : 'ordered',
    bulletStyle: parentList.attrs?.bulletStyle as
      | 'dot'
      | 'dash'
      | 'circle'
      | undefined,
    itemIndex,
    orderedStart: parentList.attrs?.order as number | undefined,
    level,
  });
  if (!prefix) return null;

  return {
    prefix,
    indent: prefix.indent,
    listSpacing: Number(parentListItem.attrs?.listSpacing ?? 0),
    isFirstItemInList: itemIndex === 0,
  };
}
