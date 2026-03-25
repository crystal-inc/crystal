import { useState } from 'react';
import { Section } from '@repo/ui-kit/layout/Section';
import { PANEL_WIDTH } from '@repo/canvas-renderer/config';
import LayerTree from './LayerTree';
import PagesSection from './PagesSection';
import AssetsPlaceholder from './AssetsPlaceholder';

type Tab = 'layers' | 'assets';

const panelStyle: React.CSSProperties = {
  width: PANEL_WIDTH,
  background: 'var(--panel-bg)',
  backdropFilter: 'blur(40px) saturate(180%)',
  WebkitBackdropFilter: 'blur(40px) saturate(180%)',
  borderRight: '0.5px solid var(--panel-border)',
};

export default function LayersPanel() {
  const [tab, setTab] = useState<Tab>('layers');

  return (
    <aside
      className="fixed top-0 left-0 h-full overflow-y-auto pt-8 z-40"
      style={panelStyle}
    >
      <div className="px-3 mb-1">
        <div
          className="flex rounded-full p-0.5 gap-0.5"
          style={{ background: 'var(--panel-input-bg)' }}
        >
          <button
            type="button"
            onClick={() => setTab('layers')}
            className={`flex-1 text-center py-1 rounded-full text-[10px] font-medium transition-all cursor-pointer ${
              tab === 'layers'
                ? 'bg-surface-hover text-foreground shadow-sm'
                : 'text-foreground-muted'
            }`}
          >
            Layers
          </button>
          <button
            type="button"
            onClick={() => setTab('assets')}
            className={`flex-1 text-center py-1 rounded-full text-[10px] font-medium transition-all cursor-pointer ${
              tab === 'assets'
                ? 'bg-surface-hover text-foreground shadow-sm'
                : 'text-foreground-muted'
            }`}
          >
            Assets
          </button>
        </div>
      </div>

      {tab === 'layers' ? (
        <>
          <Section label="Pages">
            <PagesSection />
          </Section>
          <Section label="Layers">
            <LayerTree />
          </Section>
        </>
      ) : (
        <AssetsPlaceholder />
      )}
    </aside>
  );
}
