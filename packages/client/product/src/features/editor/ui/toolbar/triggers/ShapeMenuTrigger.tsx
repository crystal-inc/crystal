import {
  NODE_TYPE_ICONS,
  type NodeTypeIconKey,
} from '../../shared/nodeTypeIcons';
import { useActiveTool } from '@/features/editor/core/hooks';

/** Renders the active shape sub-tool icon for the menu trigger. */
export function ShapeMenuTrigger() {
  const { activeTool, activeSubTools } = useActiveTool();
  const sub =
    activeTool === 'image'
      ? 'image'
      : ((activeSubTools['shapes'] ?? 'rect') as NodeTypeIconKey);
  const Icon = NODE_TYPE_ICONS[sub] ?? NODE_TYPE_ICONS.rect;
  return <Icon size={16} />;
}
