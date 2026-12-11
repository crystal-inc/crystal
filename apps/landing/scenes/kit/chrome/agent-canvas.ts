/**
 * The agent's presence on a scene canvas, from the product's own overlay: the
 * read / look / review scans (createAgentCanvasMotion) and the breathing
 * working frame, styled by AgentCanvasOverlay.css. Each is a presence span,
 * so the scene clock creates and removes it from scene time; each is fitted
 * to the target's current box on every moment it shows.
 */
import {
  AGENT_CANVAS_SCAN_MS,
  createAgentCanvasMotion,
  type AgentCanvasMotion,
  type AgentScanOperation,
} from '@/features/agent/ui/agentCanvasMotion';
import '@/features/agent/ui/AgentCanvasOverlay.css';
import type { PresenceSpan } from '../runtime/timeline';

const SVG = 'http://www.w3.org/2000/svg';

export interface CanvasBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface AgentCanvas {
  /** One scan pass over the target, starting at scene ms `from`. */
  scan(operation: AgentScanOperation, from: number): PresenceSpan;
  /** The working frame around the target from `from` until `to`. */
  working(from: number, to: number): PresenceSpan;
}

function attributes(
  node: Element,
  values: Record<string, string | number>,
): void {
  Object.entries(values).forEach(([name, value]) =>
    node.setAttribute(name, String(value)),
  );
}

/** Mount the overlay over `host`, acting on `target` (host-local px). */
export function mountAgentCanvas(
  host: HTMLElement,
  target: () => CanvasBox,
): AgentCanvas {
  const doc = host.ownerDocument;
  const overlay = doc.createElement('div');
  overlay.className = 'agent-canvas-overlay';
  const svg = doc.createElementNS(SVG, 'svg');
  // An SVG's own box defaults to 300 × 150; the overlay's inset alone does not size it.
  attributes(svg, { width: '100%', height: '100%' });
  overlay.append(svg);
  host.append(overlay);

  return {
    scan(operation, from) {
      // Named by its span, so any seek order produces the same document.
      const clipId = `agent-scan-${operation}-${from}`;
      let clipRect: SVGRectElement | undefined;
      let motion: AgentCanvasMotion | undefined;
      return {
        from,
        to: from + AGENT_CANVAS_SCAN_MS[operation],
        host: svg,
        create() {
          const group = doc.createElementNS(SVG, 'g');
          const defs = doc.createElementNS(SVG, 'defs');
          const clip = doc.createElementNS(SVG, 'clipPath');
          clip.id = clipId;
          clipRect = doc.createElementNS(SVG, 'rect');
          clip.append(clipRect);
          defs.append(clip);
          group.append(defs);
          motion = createAgentCanvasMotion(defs, clipId, operation);
          group.append(motion.element);
          return group;
        },
        place() {
          const { x, y, width, height } = target();
          if (clipRect) attributes(clipRect, { x, y, width, height });
          motion?.paint([
            { x, y },
            { x: x + width, y },
            { x: x + width, y: y + height },
            { x, y: y + height },
          ]);
        },
      };
    },
    working(from, to) {
      return {
        from,
        to,
        host: svg,
        create() {
          const frame = doc.createElementNS(SVG, 'rect');
          frame.setAttribute('class', 'agent-canvas-working-frame');
          frame.setAttribute('vector-effect', 'non-scaling-stroke');
          return frame;
        },
        place(frame) {
          const { x, y, width, height } = target();
          attributes(frame, {
            x: x + 0.5,
            y: y + 0.5,
            width: width - 1,
            height: height - 1,
          });
        },
      };
    },
  };
}
