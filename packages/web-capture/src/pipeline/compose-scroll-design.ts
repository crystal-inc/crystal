import type { WebImportLayerNode } from '@repo/api-contracts';
import { IDENTITY_AFFINE } from '@repo/engine/geometry';
import type { CapturePinnedRange } from './scroll-regions';
import { pruneViewport } from './clip-editable-layers';

export interface EditableScrollState {
  frame: WebImportLayerNode;
  range: CapturePinnedRange;
}

/** Replace scroll-reserved space with its editable scenes in one continuous page. */
export function composeScrollDesign(
  original: WebImportLayerNode,
  states: EditableScrollState[],
  viewportHeight: number,
): WebImportLayerNode {
  if (!states.length) return original;
  const groups = new Map<
    string,
    { start: number; end: number; frames: WebImportLayerNode[] }
  >();
  for (const state of states) {
    const start = Math.max(0, state.range.start);
    const end = Math.min(original.rect.height, state.range.end);
    if (end <= start) continue;
    const key = `${start}:${end}`;
    let group = groups.get(key);
    if (!group) {
      group = { start, end, frames: [] };
      groups.set(key, group);
    }
    group.frames.push(state.frame);
  }
  const children: WebImportLayerNode[] = [];
  let sourceTop = 0,
    outputTop = 0;
  const append = (frame: WebImportLayerNode) => {
    frame.rect.x = 0;
    frame.rect.y = outputTop;
    children.push(frame);
    outputTop += frame.rect.height;
  };
  const appendSource = (top: number, bottom: number) => {
    if (bottom <= top) return;
    const source = structuredClone(original);
    source.rect.y -= top;
    const height = bottom - top;
    const visible = pruneViewport(
      source,
      IDENTITY_AFFINE,
      original.rect.width,
      height,
    );
    if (!visible) return;
    append({
      kind: 'frame',
      name: `${original.name} · section ${top}–${bottom}`,
      rect: { x: 0, y: 0, width: original.rect.width, height },
      fills: [],
      opacity: 1,
      cornerRadius: 0,
      clipsContent: true,
      children: [visible],
    });
  };
  for (const group of [...groups.values()].sort((a, b) => a.start - b.start)) {
    // Overlapping nested states extend the existing section without recopying it.
    if (group.end <= sourceTop) {
      group.frames.forEach(append);
      continue;
    }
    appendSource(
      sourceTop,
      Math.min(group.end, Math.max(sourceTop, group.start + viewportHeight)),
    );
    group.frames.forEach(append);
    sourceTop = group.end;
  }
  appendSource(sourceTop, original.rect.height);
  return {
    kind: 'frame',
    name: original.name,
    rect: { x: 0, y: 0, width: original.rect.width, height: outputTop },
    fills: [],
    opacity: 1,
    cornerRadius: 0,
    clipsContent: true,
    children,
  };
}
