import type { ToolId } from '@/types/tools';

export const SHORTCUTS: Record<string, { tool: ToolId; subTool?: string }> = {
  v: { tool: 'move', subTool: 'move' },
  h: { tool: 'move', subTool: 'hand' },
  f: { tool: 'frame' },
  r: { tool: 'shapes', subTool: 'rectangle' },
  o: { tool: 'shapes', subTool: 'ellipse' },
  l: { tool: 'shapes', subTool: 'line' },
  t: { tool: 'text' },
  p: { tool: 'pen' },
  c: { tool: 'comment' },
};
