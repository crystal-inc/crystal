import { useSceneStore } from '@/store/scene';
import { Section } from '@repo/ui-kit/layout/Section';
import { FRAME_PRESETS } from '@/constants/framePresets';
import type { SceneNode } from '@/types/nodes';

interface FrameSectionProps {
  node: SceneNode;
}

export default function FrameSection({ node }: FrameSectionProps) {
  const updateNode = useSceneStore((s) => s.updateNode);

  return (
    <>
      <div className="px-4 pt-3 pb-2" style={{ borderBottom: '0.5px solid var(--panel-separator)' }}>
        <input
          type="text"
          value={node.name}
          onChange={(e) => updateNode(node.id, { name: e.target.value })}
          className="w-full text-[13px] font-medium bg-transparent text-foreground px-0 py-0.5 border-none focus:outline-none"
        />
      </div>

      <Section label="Layout">
        <div className="grid grid-cols-2 gap-x-3 gap-y-1.5">
          {(['x', 'y', 'width', 'height'] as const).map((field) => (
            <label key={field} className="flex flex-col gap-0.5">
              <span className="text-[9px] text-foreground-muted/60">
                {field === 'width' ? 'W' : field === 'height' ? 'H' : field.toUpperCase()}
              </span>
              <input
                type="number"
                value={Math.round(node[field])}
                onChange={(e) => {
                  const val = parseFloat(e.target.value);
                  if (isNaN(val)) return;
                  if ((field === 'width' || field === 'height') && val < 1) return;
                  updateNode(node.id, { [field]: val });
                }}
                className="w-full text-[11px] text-foreground-secondary px-1.5 py-1 rounded border-none"
                style={{ background: 'var(--panel-input-bg)' }}
              />
            </label>
          ))}
        </div>
        <div className="mt-1.5">
          <label className="flex flex-col gap-0.5">
            <span className="text-[9px] text-foreground-muted/60">R</span>
            <input
              type="number"
              value={Math.round(node.rotation)}
              onChange={(e) => {
                const val = parseFloat(e.target.value);
                if (isNaN(val)) return;
                updateNode(node.id, { rotation: ((val % 360) + 360) % 360 });
              }}
              className="w-full text-[11px] text-foreground-secondary px-1.5 py-1 rounded border-none"
              style={{ background: 'var(--panel-input-bg)' }}
            />
          </label>
        </div>
      </Section>

      <Section label="Preset">
        <div className="grid grid-cols-2 gap-1">
          {FRAME_PRESETS.map((preset) => {
            const isActive = node.width === preset.width && node.height === preset.height;
            return (
              <button
                key={preset.name}
                type="button"
                onClick={() => updateNode(node.id, { width: preset.width, height: preset.height })}
                className={`text-left px-2 py-1.5 rounded-md text-[10px] transition-colors cursor-pointer ${
                  isActive
                    ? 'bg-primary/10 text-primary'
                    : 'hover:bg-surface-hover text-foreground-secondary'
                }`}
              >
                <div className="font-medium">{preset.name}</div>
                <div className={`text-[9px] ${isActive ? 'text-primary/50' : 'text-foreground-muted'}`}>
                  {preset.width} × {preset.height}
                </div>
              </button>
            );
          })}
        </div>
      </Section>
    </>
  );
}
