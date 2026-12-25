import { SegmentedControl } from '@repo/ui-kit/inputs/SegmentedControl';
import type { PropertiesPanelMode } from '@/features/editor/core/stores/propertiesPanelMode';
import { PROTOTYPE_MODE_SHORTCUT_LABEL as MODE_SHORTCUT } from '@/features/editor/core/constants';

const MODE_OPTIONS = [
  { value: 'design', content: 'Design', tooltipDescription: MODE_SHORTCUT },
  {
    value: 'prototype',
    content: 'Prototype',
    tooltipDescription: MODE_SHORTCUT,
  },
] as const;

/** The panel's Design | Prototype tabs: what the sections below edit. */
export function PropertiesModeSwitch({
  mode,
  onChange,
}: {
  mode: PropertiesPanelMode;
  onChange: (mode: PropertiesPanelMode) => void;
}) {
  return (
    <div className='shrink-0 px-4 pt-3'>
      <SegmentedControl<PropertiesPanelMode>
        ariaLabel='Properties mode'
        value={mode}
        onChange={onChange}
        options={MODE_OPTIONS}
      />
    </div>
  );
}
