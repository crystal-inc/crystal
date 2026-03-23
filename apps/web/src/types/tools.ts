import type { ElementType } from 'react';

export type ToolId = 'move' | 'frame' | 'shapes' | 'pen' | 'text' | 'comment' | 'components';

/** Shortcut keys in order: modifiers first, then the key. e.g. ['ctrl', 'shift', 'K'] */
export type ShortcutKeys = string[];

export interface SubToolDefinition {
  id: string;
  label: string;
  icon: ElementType;
  shortcut?: ShortcutKeys;
  onSelect?: () => void;
  action?: boolean;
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
