import { useState, type JSX } from 'react';
import {
  FRAME_PRESET_GROUPS,
  type FramePresetGroupId,
} from '@repo/engine/nodes';
import { Section } from '@repo/ui-kit/layout/Section';
import { FramePresetRow } from './FramePresetRow';

/** The accordion's key space: the engine's groups plus the local Custom group. */
export type FramePresetSectionId = FramePresetGroupId | 'custom';

/**
 * The inspector's content while the frame tool is active — pick a size, get a
 * frame at the viewport centre.
 *
 * Groups use the raw ui-kit `Section` rather than `Properties.Section` because
 * the rows are full-bleed (they own their own horizontal padding so the hover
 * background spans the panel), which needs `bodyClassName`. `Properties.Section`
 * deliberately does not forward it — its job is property-field bodies with 12px
 * gutters.
 *
 * There is no outer collapsible wrapper: this panel IS the whole inspector in
 * this state, so collapsing it would hide everything for no benefit.
 */
export function FramePresetsPanel(): JSX.Element {
  const [expandedId, setExpandedId] = useState<FramePresetSectionId | null>(
    'phone',
  );

  return (
    <div>
      <div className='flex h-9 items-center px-3'>
        <span className='text-section-label font-medium text-foreground-secondary'>
          Create Frame
        </span>
      </div>

      {FRAME_PRESET_GROUPS.map((group) => (
        <Section
          key={group.id}
          label={group.label}
          open={expandedId === group.id}
          onOpenChange={(next) => setExpandedId(next ? group.id : null)}
          bodyClassName='pb-1'
        >
          {group.presets.map((preset) => (
            <FramePresetRow key={preset.id} preset={preset} />
          ))}
        </Section>
      ))}
    </div>
  );
}
