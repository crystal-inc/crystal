// apps/web/src/features/editor/properties/index.tsx
import { Section } from '@repo/ui-kit/layout/Section';
import { useSelectionStore } from '@/features/editor/scene/stores/selection';
import { useSceneStore } from '@/features/editor/scene/stores/scene';
import { useToolStore } from '@/features/editor/shared/stores/tools';
import BackgroundSection from '../sections/BackgroundSection';
import NodeProperties from './NodeProperties';
import { FRAME_PRESETS } from '@repo/engine/nodes';
import { PANEL_WIDTH } from '@repo/canvas-renderer/config';
import { createFrameFromPreset } from '../utils/createFrameFromPreset';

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
  // `void s.version` forces Zustand to re-run this selector on every graph
  // mutation (version is a monotonic counter), ensuring we always get the
  // latest node data even though getNode() may return the same reference.
  const node = useSceneStore((s) => {
    void s.version;
    return nodeId ? s.getNode(nodeId) : undefined;
  });
  const activeTool = useToolStore((s) => s.activeTool);
  const updateNode = useSceneStore((s) => s.updateNode);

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
                      createFrameFromPreset(preset)
                    }
                    className='text-left px-2 py-1.5 rounded-md text-[10px] transition-colors cursor-pointer hover:bg-surface-hover'
                  >
                    <div className='font-medium text-foreground-secondary'>
                      {preset.name}
                    </div>
                    <div className='text-[9px] text-foreground-muted'>
                      {preset.width} x {preset.height}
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

    return (
      <>
        <div
          className='px-3 pt-3 pb-2'
          style={{ borderBottom: '0.5px solid var(--panel-separator)' }}
        >
          <input
            type='text'
            value={node.name}
            onChange={(e) => updateNode(node.id, { name: e.target.value })}
            className='w-full h-8 text-[13px] font-medium text-foreground rounded px-3 border-none focus:outline-none focus:ring-1 focus:ring-primary'
            style={{ background: 'var(--panel-input-bg)' }}
          />
        </div>
        <NodeProperties key={node.id} node={node} />
      </>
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
