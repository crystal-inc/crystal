import { useAppearance } from '../hooks/useAppearance';
import { Properties } from '../index';
import { ScrubInput } from '@repo/ui-kit/inputs/ScrubInput';
import { Select } from '@repo/ui-kit/inputs/Select';
import type { BlendMode } from '@repo/engine/nodes';

const BLEND_OPTIONS = [
  { value: 'normal', label: 'Normal' },
  { value: 'multiply', label: 'Multiply' },
  { value: 'screen', label: 'Screen' },
  { value: 'overlay', label: 'Overlay' },
  { value: 'darken', label: 'Darken' },
  { value: 'lighten', label: 'Lighten' },
];

export function AppearanceInputs({ nodeId }: { nodeId: string }) {
  const { exists, opacity, blendMode, setOpacity, setBlendMode } = useAppearance(nodeId);
  if (!exists) return null;

  return (
    <Properties.Section label="Appearance">
      <Properties.Grid>
        <ScrubInput
          label="\u2B15"
          value={Math.round(opacity * 100)}
          onChange={(v) => setOpacity(v / 100)}
          suffix="%"
          min={0}
          max={100}
        />
        <Select
          value={blendMode}
          onChange={(v) => setBlendMode(v as BlendMode)}
          options={BLEND_OPTIONS}
        />
      </Properties.Grid>
    </Properties.Section>
  );
}
