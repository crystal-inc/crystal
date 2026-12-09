import { Pen, Pencil } from '@repo/ui-kit/icons';
import { useActiveTool } from '@/features/editor/core/hooks';

/** Renders the active pen sub-tool icon (Pen or Pencil). */
export function PenMenuTrigger() {
  const { activeSubTools } = useActiveTool();
  const Icon = activeSubTools['pen'] === 'pencil' ? Pencil : Pen;
  return <Icon size={16} />;
}
