import { Layers } from '@/features/editor/ui/layers';
import { Panel } from '@/features/editor/ui/panel';

export function PrimaryLayersPanel() {
  return (
    <Layers.Provider>
      <Panel.Tabs>
        <Panel.Tab label='Layers'>
          <Layers.Pages />
          <div
            className='mx-3 my-1'
            style={{ borderBottom: '0.5px solid var(--panel-separator)' }}
          />
          <Layers.Tree />
        </Panel.Tab>
        <Panel.Tab label='Assets'>
          <Layers.AssetsPlaceholder />
        </Panel.Tab>
      </Panel.Tabs>
    </Layers.Provider>
  );
}
