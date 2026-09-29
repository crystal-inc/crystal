import { describe, expect, it } from 'vitest';
import {
  mapAffinePoint,
  transformAffine,
  type Affine2D,
} from '@repo/engine/geometry';
import { createTestNode } from '@repo/engine/testing';
import {
  componentLayerId,
  nodeSceneTarget,
  type ResolvedSceneTarget,
} from '@repo/engine/scene';
import {
  resolvedTargetHoverChrome,
  resolvedTargetSelectionChrome,
} from '../../../src/render-core/chrome/collectResolvedTargetChrome';
import { contourAnchors } from './_chromeContour';
import type { FlatChromeBox } from '../../../src/render-core/chrome/encodeChrome';

function resolvedLayer(worldAffine?: Affine2D): ResolvedSceneTarget {
  const root = createTestNode('frame', {
    instance: { componentSetId: 'set', variantId: 'variant' },
    instanceOverrides: { properties: [] },
  });
  root.id = 'instance';
  const id = componentLayerId('label');
  const source = createTestNode('rect', {
    transform: { x: 0, y: 0, width: 40, height: 20, rotation: 0 },
    componentLayer: { id },
  });
  source.id = 'source-label';
  return {
    target: { kind: 'instance-layer', instanceId: root.id, layerPath: [id] },
    node: source,
    sourceNode: source,
    rootInstance: root,
    layerPath: [id],
    parentTarget: nodeSceneTarget(root.id),
    worldAffine:
      worldAffine ??
      transformAffine({
        x: 120,
        y: 80,
        width: 40,
        height: 20,
        rotation: 30,
      }),
    clipChain: [],
  };
}

function chromeCorners(
  box: FlatChromeBox,
): readonly { x: number; y: number }[] {
  const cx = box.x + box.w / 2;
  const cy = box.y + box.h / 2;
  const cos = Math.cos(box.rotation);
  const sin = Math.sin(box.rotation);
  const sinSkew = Math.sin(box.skew);
  const cosSkew = Math.cos(box.skew);
  return [
    [box.x, box.y],
    [box.x + box.w, box.y],
    [box.x + box.w, box.y + box.h],
    [box.x, box.y + box.h],
  ].map(([x, y]) => {
    const ox = x! - cx;
    const oy = y! - cy;
    const sx = ox + oy * sinSkew;
    const sy = oy * cosSkew;
    return {
      x: cx + sx * cos - sy * sin,
      y: cy + sx * sin + sy * cos,
    };
  });
}

describe('resolved instance target chrome', () => {
  it('keeps a selected instance layer shape outlined alongside its transform box', () => {
    const target = resolvedLayer();
    const node = createTestNode('star', {
      transform: { x: 0, y: 0, width: 40, height: 20 },
    });
    const records = resolvedTargetSelectionChrome({ ...target, node }, true);
    expect(records).toHaveLength(2);
    expect(records).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ isPrimary: true }),
        expect.objectContaining({
          isPrimary: false,
          showHandles: false,
          usesComponentAccent: true,
          contour: expect.any(Array),
        }),
      ]),
    );
  });

  it('draws a component-accent selection outline without concrete-node controls', () => {
    const records = resolvedTargetSelectionChrome(resolvedLayer(), true);
    expect(records).toHaveLength(1);
    const chrome = records[0]!;

    expect(chrome).toMatchObject({
      usesComponentAccent: true,
      isPrimary: true,
      showHandles: false,
      isDropTarget: false,
      handleMask: 0,
      bbox: { x: 120, y: 80, w: 40, h: 20 },
    });
  });

  /**
   * Selection is no longer a condition on the hover outline, and it is not a
   * parameter here any more — a selected instance keeps its outline exactly as
   * a selected rectangle does (pinned in `ChromeProducer.test.ts`, 'hover
   * outline over a selected element'). What did NOT go is the visibility rule:
   * a hidden layer draws nothing.
   */
  it('suppresses hover for a layer that is not visible', () => {
    const target = resolvedLayer();
    const hidden = {
      ...target,
      node: {
        ...target.node,
        components: {
          ...target.node.components,
          appearance: { ...target.node.components.appearance, visible: false },
        },
      },
    };

    expect(resolvedTargetHoverChrome(target)).not.toBeNull();
    expect(resolvedTargetHoverChrome(hidden)).toBeNull();
  });

  /**
   * A layer INSIDE an instance is outlined by the same rule as one outside it:
   * its own shape, carried through the affine the instance chain gives it. A
   * star inside an instance that hovered as a box would be a different product
   * on either side of a boundary the user cannot see.
   */
  it('traces a star layer inside an instance on its own arms', () => {
    const target = resolvedLayer();
    const star = createTestNode('star', {
      transform: { x: 0, y: 0, width: 40, height: 20 },
    });
    const hover = resolvedTargetHoverChrome({ ...target, node: star })!;

    expect(hover.usesComponentAccent).toBe(true);
    expect(hover.contour).toHaveLength(10);
    const centre = mapAffinePoint(target.worldAffine, { x: 20, y: 10 });
    const radii = contourAnchors(hover.contour).map((point) =>
      Math.hypot(point.x - centre.x, point.y - centre.y),
    );
    expect(Math.min(...radii)).toBeLessThan(Math.max(...radii) * 0.75);
  });

  it('gives a layer the hit test has no contour for the four corners of its box', () => {
    const target = resolvedLayer();
    const hover = resolvedTargetHoverChrome(target)!;
    const expected = [
      { x: 0, y: 0 },
      { x: 40, y: 0 },
      { x: 40, y: 20 },
      { x: 0, y: 20 },
    ].map((point) => mapAffinePoint(target.worldAffine, point));

    expect(hover.contour).toHaveLength(4);
    contourAnchors(hover.contour).forEach((anchor, index) => {
      expect(anchor.x).toBeCloseTo(expected[index]!.x, 9);
      expect(anchor.y).toBeCloseTo(expected[index]!.y, 9);
    });
  });

  it('projects a mirrored and skewed resolved layer without losing its flip geometry', () => {
    const affine = transformAffine({
      x: 120,
      y: 80,
      width: 40,
      height: 20,
      rotation: 30,
      skew: 18,
      flipHorizontal: true,
    });
    const records = resolvedTargetSelectionChrome(resolvedLayer(affine), true);
    expect(records).toHaveLength(1);
    const chrome = records[0]!;
    const actual = chromeCorners(chrome.bbox);
    const expected = [
      { x: 0, y: 0 },
      { x: 40, y: 0 },
      { x: 40, y: 20 },
      { x: 0, y: 20 },
    ].map((point) => mapAffinePoint(affine, point));

    for (const point of expected) {
      expect(
        actual.some(
          (candidate) =>
            Math.abs(candidate.x - point.x) < 1e-9 &&
            Math.abs(candidate.y - point.y) < 1e-9,
        ),
      ).toBe(true);
    }
  });
});
