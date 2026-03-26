import { Editor } from '@/features/editor/ui/editor'
import { Panel } from '@/features/editor/ui/panel'
import { FigmaToolbar } from './FigmaToolbar'
import { FigmaLayersPanel } from './FigmaLayersPanel'
import { FigmaPropertiesPanel } from './FigmaPropertiesPanel'

export function FigmaLayout() {
  return (
    <Editor.Provider>
      <Editor.Shell>
        <Editor.TopBar>
          <FigmaToolbar />
        </Editor.TopBar>
        <Editor.Content>
          <Panel.Provider side="left" defaultWidth={240}>
            <Panel.Root>
              <FigmaLayersPanel />
            </Panel.Root>
          </Panel.Provider>
          <Editor.Canvas />
          <Panel.Provider side="right" defaultWidth={300}>
            <Panel.Root>
              <FigmaPropertiesPanel />
            </Panel.Root>
          </Panel.Provider>
        </Editor.Content>
      </Editor.Shell>
    </Editor.Provider>
  )
}
