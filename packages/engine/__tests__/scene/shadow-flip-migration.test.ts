/**
 * Lazy-migration test: docs persisted prior to the canonical flip representation
 * stored a separate `transform:flipVertical` bit on each node's Y.Map. Shadow
 * rebuilds normalize via the `flipV = flipH ∘ rotation(180°)` identity so
 * callers only ever see the post-canonical form (only flipHorizontal +
 * rotation, never flipVertical).
 */
import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { rebuildShadow } from '../../src/scene/shadow';
import {
  APPEARANCE_BLEND_MODE,
  APPEARANCE_LOCKED,
  APPEARANCE_OPACITY,
  APPEARANCE_VISIBLE,
  SYS_ID,
  SYS_NAME,
  SYS_PARENT_ID,
  SYS_TYPE,
  TRANSFORM_FLIP_HORIZONTAL,
  TRANSFORM_FLIP_VERTICAL,
  TRANSFORM_HEIGHT,
  TRANSFORM_ROTATION,
  TRANSFORM_WIDTH,
  TRANSFORM_X,
  TRANSFORM_Y,
} from '../../src/scene/keys';

function buildLegacyNode(args: { flipH: boolean; flipV: boolean; rotation: number }) {
  const ydoc = new Y.Doc();
  const yNode = ydoc.getMap<unknown>('node');
  yNode.set(SYS_ID, 'n1');
  yNode.set(SYS_TYPE, 'rect');
  yNode.set(SYS_NAME, 'Rect');
  yNode.set(SYS_PARENT_ID, null);
  yNode.set(TRANSFORM_X, 0);
  yNode.set(TRANSFORM_Y, 0);
  yNode.set(TRANSFORM_WIDTH, 100);
  yNode.set(TRANSFORM_HEIGHT, 100);
  yNode.set(TRANSFORM_ROTATION, args.rotation);
  yNode.set(TRANSFORM_FLIP_HORIZONTAL, args.flipH);
  yNode.set(TRANSFORM_FLIP_VERTICAL, args.flipV);
  yNode.set(APPEARANCE_OPACITY, 1);
  yNode.set(APPEARANCE_VISIBLE, true);
  yNode.set(APPEARANCE_LOCKED, false);
  yNode.set(APPEARANCE_BLEND_MODE, 'normal');
  return yNode;
}

describe('shadow rebuild — legacy flipVertical migration', () => {
  it('legacy (flipH=false, flipV=true, rot=0) → (flipH=true, rot=180)', () => {
    const node = rebuildShadow(buildLegacyNode({ flipH: false, flipV: true, rotation: 0 }));
    expect(node?.components.transform.flipHorizontal).toBe(true);
    expect(node?.components.transform.rotation).toBe(180);
    expect('flipVertical' in node!.components.transform).toBe(false);
  });

  it('legacy (flipH=true, flipV=true, rot=0) → (flipH=false, rot=180)', () => {
    const node = rebuildShadow(buildLegacyNode({ flipH: true, flipV: true, rotation: 0 }));
    // POJO contract: flipHorizontal:false is omitted from the object (matches
    // the non-legacy shape). Use ?? false to read the effective value.
    expect(node?.components.transform.flipHorizontal ?? false).toBe(false);
    expect(node?.components.transform.rotation).toBe(180);
  });

  it('legacy (flipH=false, flipV=true, rot=90) → (flipH=true, rot=270)', () => {
    const node = rebuildShadow(buildLegacyNode({ flipH: false, flipV: true, rotation: 90 }));
    expect(node?.components.transform.flipHorizontal).toBe(true);
    expect(node?.components.transform.rotation).toBe(270);
  });

  it('no migration when flipV=false (passthrough)', () => {
    const node = rebuildShadow(buildLegacyNode({ flipH: true, flipV: false, rotation: 45 }));
    expect(node?.components.transform.flipHorizontal).toBe(true);
    expect(node?.components.transform.rotation).toBe(45);
  });

  it('flipHorizontal omitted from POJO when false (matches non-legacy shape)', () => {
    const node = rebuildShadow(buildLegacyNode({ flipH: false, flipV: false, rotation: 0 }));
    expect('flipHorizontal' in node!.components.transform).toBe(false);
  });
});
