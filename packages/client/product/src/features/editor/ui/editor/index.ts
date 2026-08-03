import { EditorProvider } from './components/Provider'
import { EditorContent } from './components/Content'
import { EditorCanvas } from './components/Canvas'
import { EditorCanvasRoot } from './components/CanvasRoot'
import { EditorDropOverlay } from './canvas/EditorDropOverlay'
import { EditorImagePlacer } from './canvas/EditorImagePlacer'

const Canvas = Object.assign(EditorCanvas, {
  Root: EditorCanvasRoot,
  DropOverlay: EditorDropOverlay,
  ImagePlacer: EditorImagePlacer,
})

export const Editor = {
  Provider: EditorProvider,
  Content: EditorContent,
  Canvas,
} as const
