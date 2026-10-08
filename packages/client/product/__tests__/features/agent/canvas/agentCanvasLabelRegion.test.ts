import { expect, it } from 'vitest';
import { agentCanvasLabelRegion } from '@/features/agent/canvas/agentCanvasLabelRegion';
import { projectAgentCanvasWorldCorners } from '@/features/agent/canvas/agentCanvasGeometry';

it('chooses the largest visible region instead of target order or off-screen area', () => {
  const box = (nodeId: string, x: number, width: number, height: number) => projectAgentCanvasWorldCorners(nodeId,
    [{ x, y: 10 }, { x: x + width, y: 10 }, { x: x + width, y: 10 + height }, { x, y: 10 + height }], { x: 0, y: 0, scale: 1 })!;
  const regions = [box('first', 0, 120, 60), box('mostly-hidden', 490, 500, 500), box('largest-visible', 150, 200, 100)];
  expect(agentCanvasLabelRegion(regions, { x: 0, y: 0, width: 500, height: 500 })).toBe('largest-visible');
});
