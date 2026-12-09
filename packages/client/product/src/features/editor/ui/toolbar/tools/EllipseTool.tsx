import { NODE_TYPE_ICONS } from '../../shared/nodeTypeIcons';
import { useActiveTool } from '@/features/editor/core/hooks';
import { SHORTCUT_KEYS } from '@/features/editor/core/constants';
import { Toolbar } from '../index';

export function EllipseTool() {
  const { activeTool, activeSubTools, setSubTool } = useActiveTool();
  const isActive =
    activeTool === 'shapes' && activeSubTools['shapes'] === 'ellipse';
  const Icon = NODE_TYPE_ICONS.ellipse;
  return (
    <Toolbar.Button
      active={isActive}
      onClick={() => setSubTool('shapes', 'ellipse')}
      label='Ellipse'
      shortcut={SHORTCUT_KEYS['ellipse']}
    >
      <Icon size={16} />
    </Toolbar.Button>
  );
}
