import { EditorProvider } from './components/Provider'
import { EditorShell } from './components/Shell'
import { EditorTopBar } from './components/TopBar'
import { EditorLeftBar } from './components/LeftBar'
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
  Shell: EditorShell,
  TopBar: EditorTopBar,
  LeftBar: EditorLeftBar,
  Content: EditorContent,
  Canvas,
} as const
