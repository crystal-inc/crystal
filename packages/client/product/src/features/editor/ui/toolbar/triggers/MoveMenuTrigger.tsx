import { Cursor, Hand } from '@repo/ui-kit/icons';
import { useActiveTool } from '@/features/editor/core/hooks';

const ICONS: Record<string, typeof Cursor> = { move: Cursor, hand: Hand };

/** Renders the active move/hand sub-tool icon for the menu trigger. */
export function MoveMenuTrigger() {
  const { activeSubTools } = useActiveTool();
  const Icon = ICONS[activeSubTools['move'] ?? 'move'] ?? Cursor;
  return <Icon size={16} />;
}
