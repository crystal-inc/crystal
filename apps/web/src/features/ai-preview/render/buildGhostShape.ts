// apps/web/src/features/ai-preview/render/buildGhostShape.ts
//
// Standalone Pixi shape pipeline for the ghost/preview layer.
// Intentionally decoupled from the main renderer's ShapeFactory — the
// factory requires a full EngineContext (text editing state, presence
// overrides, dirty flags, etc.) which is not available here.
//
// Visual accuracy is best-effort: fills, strokes, and basic geometry are
// rendered; gradient fills fall back to the first stop color; effects,
// viewport-scale details, and text decorations are skipped.

import { Container, Graphics, Text, type TextStyle } from 'pixi.js';
import type { BaseNode } from '@repo/engine/nodes';
import { rgbaToPixi } from '@repo/paint';
import type { Fill, Stroke } from '@repo/paint';

// ── color helpers ─────────────────────────────────────────────────────────

function fillToPixi(fill: Fill): { color: number; alpha: number } | null {
  if (!fill.visible) return null;
  const paint = fill.paint;
  let color: number;
  if (paint.type === 'solid') {
    color = rgbaToPixi(paint.color);
  } else {
    // gradient: use first stop color as approximation
    const stop = paint.stops[0];
    color = stop ? rgbaToPixi(stop.color) : 0xcccccc;
  }
  return { color, alpha: fill.opacity };
}

function strokeToPixi(stroke: Stroke): { color: number; alpha: number; width: number } | null {
  if (!stroke.visible) return null;
  const paint = stroke.paint;
  let color: number;
  if (paint.type === 'solid') {
    color = rgbaToPixi(paint.color);
  } else {
    const stop = paint.stops[0];
    color = stop ? rgbaToPixi(stop.color) : 0x000000;
  }
  return { color, alpha: stroke.opacity, width: stroke.width };
}

function firstTextColor(node: BaseNode): number {
  const fills = node.components.fills?.fills ?? [];
  const fill = fills.find((f) => f.visible);
  if (!fill) return 0x000000;
  const paint = fill.paint;
  if (paint.type === 'solid') return rgbaToPixi(paint.color);
  const stop = paint.stops[0];
  return stop ? rgbaToPixi(stop.color) : 0x000000;
}

// ── geometry helpers ──────────────────────────────────────────────────────

function applyFillsAndStrokes(
  g: Graphics,
  draws: ((g: Graphics, inset?: number) => void)[],
  fills: Fill[],
  strokes: Stroke[],
): void {
  for (const fill of fills) {
    const f = fillToPixi(fill);
    if (!f) continue;
    for (const draw of draws) {
      g.clear();
      draw(g, 0);
      g.fill({ color: f.color, alpha: f.alpha });
    }
  }
  for (const stroke of strokes) {
    const s = strokeToPixi(stroke);
    if (!s) continue;
    const inset =
      stroke.position === 'inside' ? s.width / 2 :
      stroke.position === 'outside' ? -s.width / 2 : 0;
    for (const draw of draws) {
      draw(g, inset);
      g.stroke({ color: s.color, alpha: s.alpha, width: s.width });
    }
  }
}

// ── public API ────────────────────────────────────────────────────────────

export function buildGhostShape(node: BaseNode): Container {
  const c = new Container();
  c.label = `ghost:${node.id}`;

  const t = node.components.transform;
  c.position.set(t.x, t.y);
  c.rotation = ((t.rotation ?? 0) * Math.PI) / 180;
  if (t.flipHorizontal) {
    c.scale.x = -1;
    c.x += t.width;
  }

  const fills = node.components.fills?.fills ?? [];
  const strokes = node.components.strokes?.strokes ?? [];

  switch (node.type) {
    case 'rect':
    case 'frame':
    case 'section':
    case 'image':
    case 'slice': {
      const g = new Graphics();
      const cr = (() => {
        const raw = node.components.cornerRadius?.cornerRadius ?? 0;
        return typeof raw === 'number' ? raw : Math.max(...raw);
      })();
      const drawRect = (gx: Graphics, inset = 0) => {
        const w = t.width - inset * 2;
        const h = t.height - inset * 2;
        const r = Math.max(0, cr - inset);
        if (r > 0) gx.roundRect(inset, inset, w, h, r);
        else gx.rect(inset, inset, w, h);
      };
      applyFillsAndStrokes(g, [drawRect], fills, strokes);
      if (fills.length === 0 && strokes.length === 0) {
        g.rect(0, 0, t.width, t.height);
        g.fill({ color: 0xcccccc, alpha: 0.3 });
      }
      c.addChild(g);
      break;
    }

    case 'ellipse': {
      const g = new Graphics();
      const drawEllipse = (gx: Graphics, inset = 0) => {
        const rx = t.width / 2 - inset;
        const ry = t.height / 2 - inset;
        gx.ellipse(t.width / 2, t.height / 2, rx, ry);
      };
      applyFillsAndStrokes(g, [drawEllipse], fills, strokes);
      if (fills.length === 0 && strokes.length === 0) {
        g.ellipse(t.width / 2, t.height / 2, t.width / 2, t.height / 2);
        g.fill({ color: 0xcccccc, alpha: 0.3 });
      }
      c.addChild(g);
      break;
    }

    case 'arrow':
    case 'line': {
      const g = new Graphics();
      const pts = node.components.points?.points ?? [[0, 0], [t.width, 0]];
      const [p0, p1] = [pts[0] ?? [0, 0], pts[pts.length - 1] ?? [t.width, 0]];
      const strokeColor = strokes[0] ? strokeToPixi(strokes[0]) : null;
      if (strokeColor) {
        g.moveTo(p0[0], p0[1]);
        g.lineTo(p1[0], p1[1]);
        g.stroke({ color: strokeColor.color, alpha: strokeColor.alpha, width: strokeColor.width });
      } else {
        g.moveTo(p0[0], p0[1]);
        g.lineTo(p1[0], p1[1]);
        g.stroke({ color: 0x888888, width: 1 });
      }
      c.addChild(g);
      break;
    }

    case 'path': {
      const g = new Graphics();
      const subPaths = node.components.path?.subPaths ?? [];
      for (const sub of subPaths) {
        if (sub.vertices.length === 0) continue;
        const first = sub.vertices[0]!;
        g.moveTo(first.x, first.y);
        for (let i = 1; i < sub.vertices.length; i++) {
          const prev = sub.vertices[i - 1]!;
          const curr = sub.vertices[i]!;
          if (prev.handleOut || curr.handleIn) {
            g.bezierCurveTo(
              prev.handleOut?.x ?? prev.x,
              prev.handleOut?.y ?? prev.y,
              curr.handleIn?.x ?? curr.x,
              curr.handleIn?.y ?? curr.y,
              curr.x,
              curr.y,
            );
          } else {
            g.lineTo(curr.x, curr.y);
          }
        }
        if (sub.closed) g.closePath();
      }
      if (fills.length > 0) {
        const f = fillToPixi(fills[0]!);
        if (f) g.fill({ color: f.color, alpha: f.alpha });
      } else {
        g.fill({ color: 0xcccccc, alpha: 0.3 });
      }
      if (strokes.length > 0) {
        const s = strokeToPixi(strokes[0]!);
        if (s) g.stroke({ color: s.color, alpha: s.alpha, width: s.width });
      }
      c.addChild(g);
      break;
    }

    case 'text': {
      const text = node.components.text;
      if (text) {
        const color = firstTextColor(node);
        const txt = new Text({
          text: text.content,
          style: {
            fontFamily: text.fontFamily,
            fontSize: text.fontSize,
            fontWeight: String(text.fontWeight) as TextStyle['fontWeight'],
            fill: color,
            wordWrap: (text.autoResize ?? 'width') !== 'width',
            wordWrapWidth: t.width,
            align: text.textAlign as 'left' | 'center' | 'right',
          },
        });
        c.addChild(txt);
      }
      break;
    }
  }

  return c;
}
