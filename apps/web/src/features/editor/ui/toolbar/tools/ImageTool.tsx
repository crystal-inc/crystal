// NODE_TYPE_ICONS.image = ImageIcon (matches), so no direct Lucide import needed after nodeTypeIcons update.
// Using NODE_TYPE_ICONS.image for consistency with the shared map.
import { NODE_TYPE_ICONS } from '../../shared/nodeTypeIcons'
import { openImagePicker } from '@/features/editor/core/utils/imagePicker'
import { SHORTCUT_KEYS } from '@/features/editor/core/constants'
import { Toolbar } from '../index'

export function ImageTool() {
  const Icon = NODE_TYPE_ICONS.image
  return (
    <Toolbar.Button onClick={() => openImagePicker()} label="Image" shortcut={SHORTCUT_KEYS['image']}>
      <Icon size={16} />
    </Toolbar.Button>
  )
}
