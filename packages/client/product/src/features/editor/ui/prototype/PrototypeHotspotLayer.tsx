import type { PrototypeHotspot } from '@/features/editor/core/prototype/prototypeHotspots';
import {
  useCanvasSurface,
  usePrototypeHotspotDisplay,
  usePrototypePlayView,
} from '@/features/editor/core/hooks';
import { useCanvasSession } from '@/features/editor/core/workspace/CanvasSessionContext';

const NO_HOTSPOTS: readonly PrototypeHotspot[] = [];

/**
 * Where a click does something in the played prototype, outlined over the
 * MAIN canvas (where the player plays): for good while H is on, or as a short
 * flash after a click that did nothing. Draws nothing and takes no pointer
 * otherwise; the player itself owns every click.
 */
export function PrototypeHotspotLayer() {
  const view = usePrototypePlayView();
  const { shown, flash } = usePrototypeHotspotDisplay();
  const main = useCanvasSession().main;
  if (!main || view === null || (!shown && flash === 0)) return null;
  return (
    <HotspotSurface
      hotspots={view.hotspots}
      shown={shown}
      // A new flash restarts its animation: a fresh element per flash.
      flashKey={shown ? null : flash}
    />
  );
}

function HotspotSurface({
  hotspots,
  shown,
  flashKey,
}: {
  readonly hotspots: readonly PrototypeHotspot[];
  readonly shown: boolean;
  readonly flashKey: number | null;
}) {
  const canvas = useCanvasSurface();
  const drawn = hotspots.length ? hotspots : NO_HOTSPOTS;
  return (
    <svg
      role='img'
      aria-label={shown ? 'Hotspots' : 'Hotspots flash'}
      className='pointer-events-none absolute inset-0 overflow-visible'
      style={{ zIndex: 37 }}
      width={canvas.width}
      height={canvas.height}
    >
      <g
        key={flashKey ?? 'shown'}
        className={shown ? undefined : 'prototype-hotspot-flash'}
      >
        {drawn.map((hotspot) => (
          <polygon
            key={hotspot.nodeId}
            points={hotspot.corners
              .map((corner) => {
                const point = canvas.toSurface(corner);
                return `${point.x},${point.y}`;
              })
              .join(' ')}
            fill='var(--prototype, var(--accent))'
            fillOpacity={0.2}
            stroke='var(--prototype, var(--accent))'
            strokeWidth={1.5}
            vectorEffect='non-scaling-stroke'
          />
        ))}
      </g>
    </svg>
  );
}
