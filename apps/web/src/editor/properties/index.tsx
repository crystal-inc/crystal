import { Section } from '@repo/ui-kit/layout/Section';
import { useSelectionStore } from '@/store/selection';
import { useSceneStore } from '@/store/scene';
import { useToolStore } from '@/store/tools';
import BackgroundSection from './sections/BackgroundSection';
import FrameSection from './sections/FrameSection';
import ElementSection from './sections/ElementSection';
import { FRAME_PRESETS } from '@/constants/framePresets';
import { PANEL_WIDTH } from '@/constants/canvas';
import { createFrameFromPreset } from './utils/createFrameFromPreset';

export default function PropertiesPanel() {
  const selectedIds = useSelectionStore((s) => s.selectedIds);
  const nodeId = selectedIds.size === 1 ? Array.from(selectedIds)[0] : null;
  const node = useSceneStore((s) => (nodeId ? s.nodes.get(nodeId) : undefined));
  const activeTool = useToolStore((s) => s.activeTool);

  if (selectedIds.size === 0) {
    return (
      <aside
        className='shrink-0 h-full overflow-y-auto border-l border-border bg-bg-secondary/50 pt-8'
        style={{ width: PANEL_WIDTH }}
      >
        <Section label='Canvas'>
          <BackgroundSection />
        </Section>

        {activeTool === 'frame' && (
          <Section label='Create Frame'>
            <div className='grid grid-cols-2 gap-1'>
              {FRAME_PRESETS.map((preset) => (
                <button
                  key={preset.name}
                  type='button'
                  onClick={() =>
                    createFrameFromPreset(preset.width, preset.height)
                  }
                  className='text-left px-2 py-1.5 rounded-md text-[10px] transition-colors cursor-pointer hover:bg-surface-hover'
                >
                  <div className='font-medium text-foreground-secondary'>
                    {preset.name}
                  </div>
                  <div className='text-[9px] text-foreground-muted'>
                    {preset.width} × {preset.height}
                  </div>
                </button>
              ))}
            </div>
          </Section>
        )}
      </aside>
    );
  }

  if (selectedIds.size > 1) {
    return (
      <aside
        className='shrink-0 h-full overflow-y-auto border-l border-border bg-bg-secondary/50 pt-3'
        style={{ width: PANEL_WIDTH }}
      >
        <div className='px-4 py-3'>
          <span className='text-xs text-foreground-muted'>
            Multiple selection
          </span>
        </div>
      </aside>
    );
  }

  if (!node) {
    return (
      <aside
        className='shrink-0 h-full overflow-y-auto border-l border-border bg-bg-secondary/50 pt-3'
        style={{ width: PANEL_WIDTH }}
      />
    );
  }

  return (
    <aside
      className='shrink-0 h-full overflow-y-auto border-l border-border bg-bg-secondary/50 pt-3'
      style={{ width: PANEL_WIDTH }}
    >
      {node.type === 'frame' ? (
        <FrameSection node={node} />
      ) : (
        <ElementSection node={node} />
      )}
    </aside>
  );
}
