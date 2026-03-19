import type { ElementType } from 'react';

export type ToolId = 'move' | 'frame' | 'shapes' | 'pen' | 'text' | 'comment' | 'components';

export interface SubToolDefinition {
  id: string;
  label: string;
  icon: ElementType;
  shortcut?: string;
}

export interface ToolDefinition {
  id: ToolId;
  label: string;
  icon: ElementType;
  shortcut: string;
  subTools?: SubToolDefinition[];
}

export interface ToolGroup {
  tools: ToolDefinition[];
}
