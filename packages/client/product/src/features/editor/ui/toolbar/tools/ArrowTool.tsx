import { NODE_TYPE_ICONS } from '../../shared/nodeTypeIcons';
import { useActiveTool } from '@/features/editor/core/hooks';
import { SHORTCUT_KEYS } from '@/features/editor/core/constants';
import { Toolbar } from '../index';

export function ArrowTool() {
  const { activeTool, activeSubTools, setSubTool } = useActiveTool();
  const isActive =
    activeTool === 'shapes' && activeSubTools['shapes'] === 'arrow';
  const Icon = NODE_TYPE_ICONS.arrow;
  return (
    <Toolbar.Button
      active={isActive}
      onClick={() => setSubTool('shapes', 'arrow')}
      label='Arrow'
      shortcut={SHORTCUT_KEYS['arrow']}
    >
      <Icon size={16} />
    </Toolbar.Button>
  );
}
