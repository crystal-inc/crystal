import { NODE_TYPE_ICONS } from '../../shared/nodeTypeIcons';
import { useActiveTool } from '@/features/editor/core/hooks';
import { SHORTCUT_KEYS } from '@/features/editor/core/constants';
import { Toolbar } from '../index';

export function LineTool() {
  const { activeTool, activeSubTools, setSubTool } = useActiveTool();
  const isActive =
    activeTool === 'shapes' && activeSubTools['shapes'] === 'line';
  const Icon = NODE_TYPE_ICONS.line;
  return (
    <Toolbar.Button
      active={isActive}
      onClick={() => setSubTool('shapes', 'line')}
      label='Line'
      shortcut={SHORTCUT_KEYS['line']}
    >
      <Icon size={16} />
    </Toolbar.Button>
  );
}
