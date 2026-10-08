import { useId, useState, type CSSProperties } from 'react';
import { Check } from '@repo/ui-kit/icons';
import { resolveBoxLabelPlacementFromCorners } from '@repo/renderer';
import { AGENT_CANVAS_LABELS } from './agentCanvasLabels';
import type { AgentCanvasActivityItem } from './canvasActivity';
import type { AgentCanvasGeometry } from './agentCanvasGeometry';
import './AgentCanvasActivity.css';

/** A visual annotation only: no pointer capture, scene writes, or selection changes. */
export function AgentCanvasRegion({
  item,
  geometry,
  showLabel = true,
}: {
  item: AgentCanvasActivityItem;
  geometry: AgentCanvasGeometry;
  showLabel?: boolean;
}) {
  const id = useId();
  const [mountedAtMs] = useState(Date.now);
  const clipId = `agent-canvas-clip-${id}`;
  const shineId = `agent-canvas-shine-${id}`;
  const points = geometry.points
    .map((point) => `${point.x - geometry.left},${point.y - geometry.top}`)
    .join(' ');
  const label =
    item.phase === 'error'
      ? AGENT_CANVAS_LABELS.error
      : AGENT_CANVAS_LABELS[item.operation][item.phase === 'settled' ? 'settled' : 'working'];
  const placement = resolveBoxLabelPlacementFromCorners(geometry.points, { side: 'top', align: 'start', gapPx: 8 });
  const captionAbove = placement && placement.normal.x * -placement.tangent.y + placement.normal.y * placement.tangent.x < 0;
  const captionStyle: CSSProperties | undefined = placement ? {
    left: placement.anchor.x + placement.normal.x * placement.gapPx - geometry.left,
    top: placement.anchor.y + placement.normal.y * placement.gapPx - geometry.top,
    transform: `rotate(${placement.angleRad}rad) translateY(${captionAbove ? '-100%' : '0'})`,
    transformOrigin: '0 0',
  } : undefined;
  const outline = (className: string, extra?: { pathLength?: string; vectorEffect?: 'non-scaling-stroke' }) => geometry.path
    ? <path className={className} d={geometry.path} transform={`translate(${-geometry.left},${-geometry.top})`} {...extra} />
    : <polygon className={className} points={points} {...extra} />;
  const style = {
    left: geometry.left,
    top: geometry.top,
    width: geometry.width,
    height: geometry.height,
    '--agent-canvas-settle': `${Math.max(0, (item.expiresAtMs ?? 0) - mountedAtMs)}ms`,
  } as CSSProperties;
  return (
    <div
      aria-hidden='true'
      className='agent-canvas-region'
      data-operation={item.operation}
      data-phase={item.phase}
      style={style}
    >
      <svg className='agent-canvas-contour' width='100%' height='100%'>
        <defs>
          <clipPath id={clipId}>
            {outline('')}
          </clipPath>
          <linearGradient id={shineId} x1='0' x2='1' y1='0' y2='0'>
            <stop offset='0' style={{ stopColor: 'var(--primary)' }} stopOpacity='0' />
            <stop offset='.48' style={{ stopColor: 'var(--primary)' }} stopOpacity='.06' />
            <stop offset='.52' style={{ stopColor: 'var(--ai)' }} stopOpacity='.16' />
            <stop offset='1' style={{ stopColor: 'var(--ai)' }} stopOpacity='0' />
          </linearGradient>
        </defs>
        {outline('agent-canvas-wash')}
        <g clipPath={`url(#${clipId})`}>
          <rect
            className='agent-canvas-sweep'
            width='100%'
            height='100%'
            fill={`url(#${shineId})`}
          />
        </g>
        {outline('agent-canvas-rim', { vectorEffect: 'non-scaling-stroke' })}
        {outline('agent-canvas-trace', { pathLength: '100', vectorEffect: 'non-scaling-stroke' })}
      </svg>
      {showLabel && placement ? (
        <div className='agent-canvas-caption' style={captionStyle}>
          {item.phase === 'settled' ? (
            <Check size={12} />
          ) : (
            <span className='agent-canvas-signal' />
          )}
          <span className='agent-canvas-caption-agent'>AI</span>
          <span>{label}</span>
        </div>
      ) : null}
    </div>
  );
}
