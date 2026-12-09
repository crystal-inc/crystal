import {
  NODE_TYPE_ICONS,
  type NodeTypeIconKey,
} from '../../shared/nodeTypeIcons';
import { useActiveTool } from '@/features/editor/core/hooks';

/** Renders the active frame/slice sub-tool icon for the menu trigger. */
export function FrameMenuTrigger() {
  const { activeSubTools } = useActiveTool();
  const sub = (activeSubTools['frame'] ?? 'frame') as NodeTypeIconKey;
  const Icon = NODE_TYPE_ICONS[sub] ?? NODE_TYPE_ICONS.frame;
  return <Icon size={16} />;
}
