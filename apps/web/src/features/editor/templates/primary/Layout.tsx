import { Editor } from '@/features/editor/ui/editor'
import { Panel } from '@/features/editor/ui/panel'
import { PrimaryToolbar } from './Toolbar'
import { PrimaryLayersPanel } from './LayersPanel'
import { PrimaryPropertiesPanel } from './PropertiesPanel'

export function PrimaryLayout() {
  return (
    <Editor.Provider>
      <Editor.Shell>
        <Editor.Content>
          <Panel.Provider side="left" defaultWidth={240}>
            <Panel.Root>
              <PrimaryLayersPanel />
            </Panel.Root>
          </Panel.Provider>
          <Editor.Canvas />
          <Panel.Provider side="right" defaultWidth={300}>
            <Panel.Root>
              <PrimaryPropertiesPanel />
            </Panel.Root>
          </Panel.Provider>
        </Editor.Content>
        <div className="fixed bottom-4 left-1/2 -translate-x-1/2 z-50 scale-110 origin-bottom">
          <PrimaryToolbar />
        </div>
      </Editor.Shell>
    </Editor.Provider>
  )
}
