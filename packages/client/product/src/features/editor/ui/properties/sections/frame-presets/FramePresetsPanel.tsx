import { useState, type JSX } from 'react';
import {
  FRAME_PRESET_GROUPS,
  type FramePresetGroup,
  type FramePresetGroupId,
} from '@repo/engine/nodes';
import { Section } from '@repo/ui-kit/layout/Section';
import { Search } from '@repo/ui-kit/icons';
import { Properties } from '../../index';
import { FramePresetRow } from './FramePresetRow';
import { matchesFramePreset } from './framePresetSearch';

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
  const [query, setQuery] = useState('');

  const normalized = query.trim().toLowerCase();
  const searching = normalized.length > 0;
  const groups = visibleGroups(normalized);

  return (
    <div>
      <div className='flex h-9 items-center px-3'>
        <span className='text-section-label font-medium text-foreground-secondary'>
          Create Frame
        </span>
      </div>

      <label className='mb-2 flex items-center gap-1.5 px-3'>
        <span className='sr-only'>Search sizes</span>
        <div
          className='flex h-7 w-full items-center gap-1.5 rounded px-2'
          style={{ background: 'var(--panel-input-bg)' }}
        >
          <Search size={11} className='shrink-0 text-app-label-muted' />
          <input
            type='text'
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder='Search sizes…'
            className='min-w-0 flex-1 bg-transparent text-label text-foreground placeholder:text-app-label-muted focus:outline-none'
          />
        </div>
      </label>

      {groups.map((group) => (
        <Section
          key={group.id}
          label={group.label}
          // While searching, the accordion is bypassed so every hit is visible
          // at once. Typing never touches `expandedId`, so clearing the query
          // returns to whatever the user had open — or to the group whose
          // header they clicked while filtered (see `onOpenChange`).
          open={searching || expandedId === group.id}
          onOpenChange={(next) => {
            // `Section` is fully controlled, and while searching `open` is
            // forced to `true` for every rendered group — so `next` is derived
            // from that constant and is always `false`. It carries no
            // information, and honouring it would null the accordion while the
            // section stays visually open: a dead header that silently discards
            // the state the comment above promises to restore. Read the click
            // for what it means instead — "this is the group I care about" — so
            // clearing the query lands on the group the user was just reading.
            if (searching) {
              setExpandedId(group.id);
              return;
            }
            setExpandedId(next ? group.id : null);
          }}
          bodyClassName='pb-1'
        >
          {group.presets.map((preset) => (
            <FramePresetRow key={preset.id} preset={preset} />
          ))}
        </Section>
      ))}

      {groups.length === 0 && (
        <div className='px-3 pb-2'>
          <Properties.EmptyState>No sizes match</Properties.EmptyState>
        </div>
      )}
    </div>
  );
}

/**
 * The groups to render for a (normalized) query: everything when the query is
 * empty, otherwise only groups with at least one hit, each narrowed to its hits.
 */
function visibleGroups(normalized: string): readonly FramePresetGroup[] {
  if (normalized.length === 0) return FRAME_PRESET_GROUPS;

  return FRAME_PRESET_GROUPS.map((group) => ({
    ...group,
    presets: group.presets.filter((preset) =>
      matchesFramePreset(preset, normalized),
    ),
  })).filter((group) => group.presets.length > 0);
}
