import { Editor } from '@/features/editor/ui/editor'
import { Panel } from '@/features/editor/ui/panel'
import { FigmaToolbar } from './FigmaToolbar'
import { FigmaLayersPanel } from './FigmaLayersPanel'
import { FigmaPropertiesPanel } from './FigmaPropertiesPanel'

export function FigmaLayout() {
  return (
    <Editor.Provider>
      <Editor.Shell>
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
        <div className="fixed bottom-4 left-1/2 -translate-x-1/2 z-50 scale-110 origin-bottom">
          <FigmaToolbar />
        </div>
      </Editor.Shell>
    </Editor.Provider>
  )
}
