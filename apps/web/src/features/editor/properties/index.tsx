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

const panelStyle: React.CSSProperties = {
  width: PANEL_WIDTH,
  background: 'var(--panel-bg)',
  backdropFilter: 'blur(40px) saturate(180%)',
  WebkitBackdropFilter: 'blur(40px) saturate(180%)',
  borderLeft: '0.5px solid var(--panel-border)',
};

export default function PropertiesPanel() {
  const selectedIds = useSelectionStore((s) => s.selectedIds);
  const nodeId = selectedIds.size === 1 ? Array.from(selectedIds)[0] : null;
  const node = useSceneStore((s) => (nodeId ? s.nodes.get(nodeId) : undefined));
  const activeTool = useToolStore((s) => s.activeTool);

  const content = (() => {
    if (selectedIds.size === 0) {
      return (
        <>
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
        </>
      );
    }

    if (selectedIds.size > 1) {
      return (
        <div className='px-4 py-3'>
          <span className='text-xs text-foreground-muted'>
            {selectedIds.size} elements selected
          </span>
        </div>
      );
    }

    if (!node) return null;

    return node.type === 'frame' ? (
      <FrameSection node={node} />
    ) : (
      <ElementSection node={node} />
    );
  })();

  return (
    <aside
      className='fixed top-0 right-0 h-full overflow-y-auto pt-8 z-40'
      style={panelStyle}
    >
      {content}
    </aside>
  );
}
