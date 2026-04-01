import { useArrowheads } from '../hooks/useArrowheads';
import { Properties } from '../index';
import { Select } from '@repo/ui-kit/inputs/Select';

const ARROWHEAD_OPTIONS = [
  { value: 'none', label: 'None' },
  { value: 'arrow', label: 'Arrow' },
  { value: 'circle', label: 'Circle' },
];

export function ArrowheadInputs({ nodeId }: { nodeId: string }) {
  const { exists, startArrowhead, endArrowhead, setStartArrowhead, setEndArrowhead } = useArrowheads(nodeId);
  if (!exists) return null;

  return (
    <Properties.Section label="Arrowheads">
      <Properties.Grid>
        <Select value={startArrowhead} onChange={(v) => setStartArrowhead(v as 'none' | 'arrow' | 'circle')} options={ARROWHEAD_OPTIONS} />
        <Select value={endArrowhead} onChange={(v) => setEndArrowhead(v as 'none' | 'arrow' | 'circle')} options={ARROWHEAD_OPTIONS} />
      </Properties.Grid>
    </Properties.Section>
  );
}
