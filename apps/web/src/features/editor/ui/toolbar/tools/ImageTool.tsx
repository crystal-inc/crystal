import { ImageIcon } from 'lucide-react'
import { openImagePicker } from '@/features/editor/shared/utils/imagePicker'
import { SHORTCUT_KEYS } from '@/features/editor/core/constants/shortcuts'
import { Toolbar } from '../index'

export function ImageTool() {
  return (
    <Toolbar.Button onClick={() => openImagePicker()} label="Image" shortcut={SHORTCUT_KEYS['image']}>
      <ImageIcon size={16} />
    </Toolbar.Button>
  )
}
