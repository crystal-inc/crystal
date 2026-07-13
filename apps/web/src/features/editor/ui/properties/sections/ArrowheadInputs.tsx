import { useArrowheads } from '../hooks/useArrowheads';
import { Properties } from '../index';
import { Select } from '@repo/ui-kit/inputs/Select';
import { valueOrFallback } from '@/features/editor/core/utils/mixed';

const ARROWHEAD_OPTIONS = [
  { value: 'none', label: 'None' },
  { value: 'arrow', label: 'Arrow' },
  { value: 'circle', label: 'Circle' },
];

export function ArrowheadInputs({ ids }: { ids: readonly string[] }) {
  const { exists, startArrowhead, endArrowhead, setStartArrowhead, setEndArrowhead } = useArrowheads(ids);
  if (!exists) return null;

  return (
    <Properties.Section label="Arrowheads">
      <Properties.Field>
        <Properties.Grid>
          <Select
            aria-label="Start arrowhead"
            value={valueOrFallback<'none' | 'arrow' | 'circle'>(startArrowhead, 'none')}
            onChange={(v) => setStartArrowhead(v as 'none' | 'arrow' | 'circle')}
            options={ARROWHEAD_OPTIONS}
          />
          <Select
            aria-label="End arrowhead"
            value={valueOrFallback<'none' | 'arrow' | 'circle'>(endArrowhead, 'none')}
            onChange={(v) => setEndArrowhead(v as 'none' | 'arrow' | 'circle')}
            options={ARROWHEAD_OPTIONS}
          />
        </Properties.Grid>
      </Properties.Field>
    </Properties.Section>
  );
}
