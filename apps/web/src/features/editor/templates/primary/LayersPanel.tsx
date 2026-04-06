import { ChevronLeft } from 'lucide-react';
import { Layers } from '@/features/editor/ui/layers';
import { Panel } from '@/features/editor/ui/panel';

interface PrimaryLayersPanelProps {
  onNavigateHome: () => void;
}

export function PrimaryLayersPanel({ onNavigateHome }: PrimaryLayersPanelProps) {
  return (
    <Layers.Provider>
      <button
        type="button"
        onClick={onNavigateHome}
        className="group flex items-center gap-1 px-3 pt-3 pb-3 cursor-pointer"
      >
        <ChevronLeft size={14} className="text-foreground-muted group-hover:text-foreground transition-colors -ml-0.5" />
        <span className="text-[12px] font-medium text-foreground-muted group-hover:text-foreground transition-colors">
          Go Home
        </span>
      </button>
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
