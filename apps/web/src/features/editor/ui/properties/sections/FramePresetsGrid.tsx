import { FRAME_PRESETS } from '@repo/engine/nodes';
import { createPresetFrameFromViewport } from '@/features/editor/core/operations/interactive/createPresetFrameFromViewport';
import { Properties } from '../index';

export function FramePresetsGrid() {
  return (
    <Properties.Section label="Create Frame">
      <div className="grid grid-cols-2 gap-1">
        {FRAME_PRESETS.map((preset) => (
          <button
            key={preset.name}
            type="button"
            onClick={() => createPresetFrameFromViewport(preset)}
            className="text-left px-2 py-1.5 rounded-md text-caption transition-colors cursor-pointer hover:bg-surface-hover"
          >
            <div className="font-medium text-foreground-secondary">
              {preset.name}
            </div>
            <div className="text-caption text-foreground-muted">
              {preset.width} x {preset.height}
            </div>
          </button>
        ))}
      </div>
    </Properties.Section>
  );
}
