import { NODE_TYPE_ICONS } from '../../shared/nodeTypeIcons';
import { useActiveTool } from '@/features/editor/core/hooks';
import { SHORTCUT_KEYS } from '@/features/editor/core/constants';
import { Toolbar } from '../index';

export function StarTool() {
  const { activeTool, activeSubTools, setSubTool } = useActiveTool();
  const isActive =
    activeTool === 'shapes' && activeSubTools['shapes'] === 'star';
  const Icon = NODE_TYPE_ICONS.star;
  return (
    <Toolbar.Button
      active={isActive}
      onClick={() => setSubTool('shapes', 'star')}
      label='Star'
      shortcut={SHORTCUT_KEYS['star']}
    >
      <Icon size={16} />
    </Toolbar.Button>
  );
}
