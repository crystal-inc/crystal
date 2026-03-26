import { EditorProvider } from './components/Provider'
import { EditorShell } from './components/Shell'
import { EditorTopBar } from './components/TopBar'
import { EditorLeftBar } from './components/LeftBar'
import { EditorContent } from './components/Content'
import { EditorCanvas } from './components/Canvas'

export const Editor = {
  Provider: EditorProvider,
  Shell: EditorShell,
  TopBar: EditorTopBar,
  LeftBar: EditorLeftBar,
  Content: EditorContent,
  Canvas: EditorCanvas,
} as const
