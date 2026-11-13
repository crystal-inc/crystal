import { NODE_TYPE_ICONS } from '../../shared/nodeTypeIcons';
import { useActiveTool } from '@/features/editor/core/hooks';
import { openImagePicker } from '@/features/editor/core/utils/imagePicker';
import { SHORTCUT_KEYS } from '@/features/editor/core/constants';
import { Toolbar } from '../index';

export function ImageTool() {
  const Icon = NODE_TYPE_ICONS.image;
  const { activeTool } = useActiveTool();
  return (
    <Toolbar.Button
      active={activeTool === 'image'}
      onClick={() => openImagePicker()}
      label='Image'
      shortcut={SHORTCUT_KEYS['image']}
    >
      <Icon size={16} />
    </Toolbar.Button>
  );
}
