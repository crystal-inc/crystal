import { useState } from 'react';
import { useMountEffect } from '@repo/shared/react';
import type { CheckpointActivityTarget } from '../checkpoints/checkpointActivityTargets';
import './designRunCanvasActivity.css';

/** Remount only for changed checkpoint content, never for presence heartbeats. */
export function DesignRunElementHighlights({
  elements,
  transform,
}: Readonly<{
  elements: readonly CheckpointActivityTarget[];
  transform: string;
}>) {
  const [visible, setVisible] = useState(true);
  useMountEffect(() => {
    const timeout = setTimeout(() => setVisible(false), 1_400);
    return () => clearTimeout(timeout);
  });
  if (!visible) return null;
  return (
    <svg
      className='absolute inset-0 h-full w-full overflow-visible'
      fill='none'
    >
      <g transform={transform} className='design-run-element-highlight'>
        {elements.map(({ nodeId, bounds }) => (
          <rect
            key={nodeId}
            x={bounds.x}
            y={bounds.y}
            width={bounds.width}
            height={bounds.height}
            stroke='currentColor'
            strokeWidth={1}
            vectorEffect='non-scaling-stroke'
          />
        ))}
      </g>
    </svg>
  );
}
