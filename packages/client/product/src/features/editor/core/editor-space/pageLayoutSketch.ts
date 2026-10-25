import type { SceneGraphLike } from '@repo/engine/scene';

/** At most this many top-level boxes are sketched; the rest are too small to read. */
const MAX_SKETCH_BOXES = 64;

export interface PageLayoutSketch {
  readonly viewBox: string;
  readonly boxes: readonly {
    x: number;
    y: number;
    width: number;
    height: number;
  }[];
  /** Width over height of the area the boxes cover. */
  readonly aspect: number;
  /** Corner radius and stroke in sketch units, proportional to the extent. */
  readonly radius: number;
  readonly stroke: number;
}

/**
 * A page reduced to the boxes of its top-level layers, in page coordinates —
 * enough to recognise a page by its layout at a glance, read straight off the
 * graph without rendering anything. `null` for a page with nothing on it.
 */
export function pageLayoutSketch(
  graph: SceneGraphLike,
): PageLayoutSketch | null {
  const boxes = graph
    .getRootIds()
    .slice(0, MAX_SKETCH_BOXES)
    .flatMap((id) => {
      const node = graph.getNode(id);
      const transform = node?.components.transform;
      if (!transform || transform.width <= 0 || transform.height <= 0)
        return [];
      return [
        {
          x: transform.x,
          y: transform.y,
          width: transform.width,
          height: transform.height,
        },
      ];
    });
  if (boxes.length === 0) return null;
  const left = Math.min(...boxes.map((box) => box.x));
  const top = Math.min(...boxes.map((box) => box.y));
  const right = Math.max(...boxes.map((box) => box.x + box.width));
  const bottom = Math.max(...boxes.map((box) => box.y + box.height));
  const extent = Math.max(right - left, bottom - top);
  return {
    viewBox: `${left} ${top} ${right - left} ${bottom - top}`,
    boxes,
    aspect: (right - left) / (bottom - top),
    radius: extent * 0.01,
    stroke: 1,
  };
}
