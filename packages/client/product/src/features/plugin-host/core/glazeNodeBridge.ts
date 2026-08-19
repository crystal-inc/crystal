/**
 * The ONE mapping between a Crystal `BaseNode` and the SDK's neutral glaze
 * shapes, in both directions.
 *
 * It lives on its own because TWO host features need it — the plugin host, which
 * hands a `GlazeSurface` to the SDK's glaze backend, and canvas sync, which has
 * to describe a Crystal node in exactly the vocabulary the far side of a pairing
 * speaks. A second copy of this mapping would be a second answer to "what colour
 * is this rectangle", and two answers that disagree by a field make every
 * comparison across the boundary fail — which, for sync, means two canvases
 * pushing the same fill at each other for ever.
 *
 * Both directions are here on purpose. A binding that could only read would
 * leave its caller to invent the write, and that is how the second copy starts.
 */

import type { BaseNode, CornerRadius, NodeComponents } from '@repo/engine/nodes';
import { hasComponent } from '@repo/engine/nodes';
import { isUniformValue, perCornerValue, uniformValue } from '@repo/shared';
import { createColorStop, strokeScalarWidth, type Fill, type Paint, type Stroke } from '@repo/paint';
import type {
  GlazeCornerRadius,
  GlazeFill,
  GlazePaint,
  GlazeRichNode,
  GlazeStroke,
  GlazeSurface,
} from '@glaze/universal-plugin/glaze';

// ── BaseNode → GlazeRichNode (the R1 read direction, at the host boundary) ──

export type GlazeScalar =
  ReturnType<NonNullable<GlazeSurface['getNodeSnapshot']>> extends infer T
    ? T extends null
      ? never
      : NonNullable<T>
    : never;

export function baseNodeToScalar(node: BaseNode): NonNullable<GlazeScalar> {
  const t = node.components.transform;
  const a = node.components.appearance;
  return {
    type: node.type,
    x: t.x,
    y: t.y,
    width: t.width,
    height: t.height,
    rotation: t.rotation,
    name: node.name,
    opacity: a.opacity,
    visible: a.visible,
    locked: a.locked,
  };
}

export function toGlazeCorner(node: BaseNode): GlazeCornerRadius | undefined {
  if (!hasComponent(node, 'cornerRadius')) return undefined;
  const c = node.components.cornerRadius.cornerRadius;
  if (isUniformValue(c)) return { radius: c.value };
  return { ...c.values };
}

export function toGlazePaint(paint: Paint): GlazePaint {
  if (paint.type === 'solid')
    return { type: 'solid', color: { ...paint.color } };
  if (paint.type === 'image') {
    return {
      type: 'image',
      imageHash: paint.imageHash,
      scaleMode: paint.scaleMode,
      ...(paint.adjustments ? { adjustments: { ...paint.adjustments } } : {}),
      ...(paint.cropTransform
        ? { cropTransform: [...paint.cropTransform] }
        : {}),
      ...(paint.tileScale === undefined ? {} : { tileScale: paint.tileScale }),
    };
  }
  const stops = paint.stops.map(({ position, color }) => ({
    position,
    color: { ...color },
  }));
  const transform = paint.transform
    ? { transform: [...paint.transform] as typeof paint.transform }
    : {};
  switch (paint.type) {
    case 'linear-gradient':
      return { type: paint.type, angle: paint.angle, stops, ...transform };
    case 'radial-gradient':
      return {
        type: paint.type,
        center: { ...paint.center },
        radius: { ...paint.radius },
        stops,
        ...transform,
      };
    case 'angular-gradient':
      return {
        type: paint.type,
        center: { ...paint.center },
        angle: paint.angle,
        stops,
        ...transform,
      };
    case 'diamond-gradient':
      return {
        type: paint.type,
        center: { ...paint.center },
        radius: { ...paint.radius },
        stops,
        ...transform,
      };
  }
}

export function fromGlazePaint(paint: GlazePaint): Paint {
  if (paint.type === 'solid')
    return { type: 'solid', color: { ...paint.color } };
  if (paint.type === 'image') {
    return {
      type: 'image',
      imageHash: paint.imageHash,
      scaleMode: paint.scaleMode,
      ...(paint.adjustments ? { adjustments: { ...paint.adjustments } } : {}),
      ...(paint.cropTransform
        ? { cropTransform: [...paint.cropTransform] }
        : {}),
      ...(paint.tileScale === undefined ? {} : { tileScale: paint.tileScale }),
    };
  }
  const stops = paint.stops.map((stop) =>
    createColorStop({
      position: stop.position,
      color: { ...stop.color },
    }),
  );
  const transform = paint.transform
    ? { transform: [...paint.transform] as typeof paint.transform }
    : {};
  switch (paint.type) {
    case 'linear-gradient':
      return { type: paint.type, angle: paint.angle, stops, ...transform };
    case 'radial-gradient':
      return {
        type: paint.type,
        center: { ...paint.center },
        radius: { ...paint.radius },
        stops,
        ...transform,
      };
    case 'angular-gradient':
      return {
        type: paint.type,
        center: { ...paint.center },
        angle: paint.angle,
        stops,
        ...transform,
      };
    case 'diamond-gradient':
      return {
        type: paint.type,
        center: { ...paint.center },
        radius: { ...paint.radius },
        stops,
        ...transform,
      };
  }
}

export function toGlazeFill(fill: Fill): GlazeFill {
  return { ...fill, paint: toGlazePaint(fill.paint) };
}

export function toGlazeStroke(stroke: Stroke): GlazeStroke {
  // GlazeStroke carries a scalar `width` (the plugin SDK is uniform-only); a
  // per-side weight reduces to its effective scalar (max side).
  const { weight, ...rest } = stroke;
  return {
    ...rest,
    paint: toGlazePaint(stroke.paint),
    width: strokeScalarWidth(weight),
  };
}

export function fromGlazeFill(fill: GlazeFill): Fill {
  return { ...fill, paint: fromGlazePaint(fill.paint) };
}

export function fromGlazeStroke(stroke: GlazeStroke): Stroke {
  const { width, ...rest } = stroke;
  return {
    ...rest,
    paint: fromGlazePaint(stroke.paint),
    weight: uniformValue(width),
  };
}

export function fromGlazeCorner(cornerRadius: GlazeCornerRadius): CornerRadius {
  if ('radius' in cornerRadius) return uniformValue(cornerRadius.radius);
  return perCornerValue({ ...cornerRadius });
}

export function fromGlazeNodeComponents(
  components: Record<string, unknown> | undefined,
): Partial<NodeComponents> | undefined {
  if (!components) return undefined;
  const result = { ...components } as Record<string, unknown>;
  if (Array.isArray(result.fills)) {
    result.fills = { fills: (result.fills as GlazeFill[]).map(fromGlazeFill) };
  }
  if (Array.isArray(result.strokes)) {
    result.strokes = {
      strokes: (result.strokes as GlazeStroke[]).map(fromGlazeStroke),
    };
  }
  if (Array.isArray(result.effects))
    result.effects = { effects: result.effects };
  if (result.cornerRadius) {
    result.cornerRadius = {
      cornerRadius: fromGlazeCorner(result.cornerRadius as GlazeCornerRadius),
    };
  }
  return result as Partial<NodeComponents>;
}

export function baseNodeToGlazeRich(
  node: BaseNode,
  childrenIds: readonly string[],
): GlazeRichNode {
  const scalar = baseNodeToScalar(node);
  return {
    id: node.id,
    ...scalar,
    // Internal interaction identities never cross the plugin contract.
    fills: hasComponent(node, 'fills')
      ? node.components.fills.fills.map(toGlazeFill)
      : [],
    strokes: hasComponent(node, 'strokes')
      ? node.components.strokes.strokes.map(toGlazeStroke)
      : [],
    cornerRadius: toGlazeCorner(node),
    effects: hasComponent(node, 'effects')
      ? node.components.effects.effects
      : [],
    blendMode: node.components.appearance.blendMode,
    parentId: node.parentId,
    childrenIds: [...childrenIds],
  };
}

