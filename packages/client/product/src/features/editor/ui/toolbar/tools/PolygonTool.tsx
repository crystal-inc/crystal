import { NODE_TYPE_ICONS } from '../../shared/nodeTypeIcons';
import { useActiveTool } from '@/features/editor/core/hooks';
import { SHORTCUT_KEYS } from '@/features/editor/core/constants';
import { Toolbar } from '../index';

export function PolygonTool() {
  const { activeTool, activeSubTools, setSubTool } = useActiveTool();
  const isActive =
    activeTool === 'shapes' && activeSubTools['shapes'] === 'polygon';
  const Icon = NODE_TYPE_ICONS.polygon;
  return (
    <Toolbar.Button
      active={isActive}
      onClick={() => setSubTool('shapes', 'polygon')}
      label='Polygon'
      shortcut={SHORTCUT_KEYS['polygon']}
    >
      <Icon size={16} />
    </Toolbar.Button>
  );
}
