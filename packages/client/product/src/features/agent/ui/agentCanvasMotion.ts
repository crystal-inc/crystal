import type { CanvasActivity } from '../application/agentCanvasActivity';
import type { CanvasQuad } from './agentCanvasGeometry';

const SVG = 'http://www.w3.org/2000/svg';
export const AGENT_CANVAS_SCAN_MS = { read: 1050, look: 1400, review: 1400 };

export interface AgentCanvasMotion {
  readonly element: SVGGElement;
  paint(quad: CanvasQuad): void;
  dispose(): void;
}

/** Local 1000 × 1000 motion is projected onto the target's actual affine box. */
export function createAgentCanvasMotion(
  defs: SVGDefsElement,
  clipId: string,
  operation: Exclude<CanvasActivity['operation'], 'edit'>,
): AgentCanvasMotion {
  const element = document.createElementNS(SVG, 'g');
  element.setAttribute('clip-path', `url(#${clipId})`);
  element.dataset.agentMotion = operation;
  const local = document.createElementNS(SVG, 'g');
  element.append(local);
  const gradient = document.createElementNS(
    SVG,
    operation === 'look' ? 'radialGradient' : 'linearGradient',
  );
  gradient.id = clipId + '-light';
  if (operation !== 'look') {
    gradient.setAttribute('x1', '0');
    gradient.setAttribute('y1', '0');
    gradient.setAttribute('x2', operation === 'review' ? '1' : '0');
    gradient.setAttribute('y2', operation === 'review' ? '0' : '1');
  }
  const stops =
    operation === 'read'
      ? [
          [0, 0],
          [1, 0.13],
        ]
      : operation === 'look'
        ? [
            [0, 0.086],
            [0.45, 0.047],
            [1, 0],
          ]
        : [
            [0, 0],
            [0.55, 0.16],
            [1, 0],
          ];
  for (const [offset, opacity] of stops) {
    const stop = document.createElementNS(SVG, 'stop');
    stop.setAttribute('offset', String(offset));
    stop.setAttribute(
      'stop-color',
      operation === 'look'
        ? 'var(--agent-look-light)'
        : operation === 'review'
          ? 'var(--agent-review-light)'
          : 'currentColor',
    );
    stop.setAttribute('stop-opacity', String(opacity));
    gradient.append(stop);
  }
  defs.append(gradient);
  const motion = document.createElementNS(SVG, 'g');
  motion.classList.add('agent-canvas-motion');
  motion.dataset.operation = operation;
  motion.style.animationDuration = `${AGENT_CANVAS_SCAN_MS[operation]}ms`;
  local.append(motion);
  if (operation === 'look') {
    const light = document.createElementNS(SVG, 'ellipse');
    light.setAttribute('cx', '500');
    light.setAttribute('cy', '-350');
    light.setAttribute('rx', '950');
    light.setAttribute('ry', '300');
    light.setAttribute('fill', `url(#${gradient.id})`);
    motion.append(light);
  } else {
    const light = document.createElementNS(SVG, 'rect');
    light.setAttribute('fill', `url(#${gradient.id})`);
    if (operation === 'read') {
      light.setAttribute('x', '0');
      light.setAttribute('y', '-200');
      light.setAttribute('width', '1000');
      light.setAttribute('height', '200');
      const line = document.createElementNS(SVG, 'line');
      line.setAttribute('x1', '0');
      line.setAttribute('x2', '1000');
      line.setAttribute('stroke', 'currentColor');
      line.setAttribute('stroke-width', '1');
      line.setAttribute('vector-effect', 'non-scaling-stroke');
      line.setAttribute('opacity', '.75');
      motion.append(line);
    } else {
      local.setAttribute('color', 'var(--agent-review-light)');
      light.setAttribute('x', '-600');
      light.setAttribute('y', '-1000');
      light.setAttribute('width', '330');
      light.setAttribute('height', '3000');
    }
    motion.append(light);
  }
  return {
    element,
    paint([origin, right, , bottom]) {
      local.setAttribute(
        'transform',
        `matrix(${(right.x - origin.x) / 1000} ${(right.y - origin.y) / 1000} ${(bottom.x - origin.x) / 1000} ${(bottom.y - origin.y) / 1000} ${origin.x} ${origin.y})`,
      );
    },
    dispose() {
      element.remove();
      gradient.remove();
    },
  };
}
