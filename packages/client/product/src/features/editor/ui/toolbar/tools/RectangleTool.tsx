import { NODE_TYPE_ICONS } from '../../shared/nodeTypeIcons';
import { useActiveTool } from '@/features/editor/core/hooks';
import { SHORTCUT_KEYS } from '@/features/editor/core/constants';
import { Toolbar } from '../index';

export function RectangleTool() {
  const { activeTool, activeSubTools, setSubTool } = useActiveTool();
  const isActive =
    activeTool === 'shapes' && (activeSubTools['shapes'] ?? 'rect') === 'rect';
  const Icon = NODE_TYPE_ICONS.rect;
  return (
    <Toolbar.Button
      active={isActive}
      onClick={() => setSubTool('shapes', 'rect')}
      label='Rectangle'
      shortcut={SHORTCUT_KEYS['rect']}
    >
      <Icon size={16} />
    </Toolbar.Button>
  );
}
