import { NODE_TYPE_ICONS } from '../../shared/nodeTypeIcons';
import { useActiveTool } from '@/features/editor/core/hooks';
import { SHORTCUT_KEYS } from '@/features/editor/core/constants';
import { Toolbar } from '../index';

export function TextTool() {
  const { activeTool, setTool } = useActiveTool();
  const Icon = NODE_TYPE_ICONS.text;
  return (
    <Toolbar.Button
      active={activeTool === 'text'}
      onClick={() => setTool('text')}
      label='Text'
      shortcut={SHORTCUT_KEYS['text']}
    >
      <Icon size={16} />
    </Toolbar.Button>
  );
}
