// TODO: Add rulers and guides after per-page persistence and snapping behavior are approved.
export type ToolId =
  | 'move'
  | 'frame'
  | 'shapes'
  | 'image'
  | 'pen'
  | 'text'
  | 'comment'
  | 'components';

/** Shortcut keys in order: modifiers first, then the key. e.g. ['ctrl', 'shift', 'K'] */
export type ShortcutKeys = string[];
