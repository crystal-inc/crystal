import { FIELD_SURFACE_CLASS } from '@repo/ui-kit/inputs/fieldSurface';
import { useState, type JSX } from 'react';
import {
  FRAME_PRESET_GROUPS,
  type FramePresetGroup,
  type FramePresetGroupId,
} from '@repo/engine/nodes';
import { Section } from '@repo/ui-kit/layout/Section';
import { Frame, Search } from '@repo/ui-kit/icons';
import { useCustomFramePresets } from '@/features/editor/core/hooks/useCustomFramePresets';
import { InspectorHeader } from '../../components/InspectorHeader';
import { Properties } from '../../index';
import { CustomFramePresetsSection } from './CustomFramePresetsSection';
import { FramePresetRow } from './FramePresetRow';
import { matchesFramePreset } from './framePresetSearch';

/** The accordion's key space: the engine's groups plus the local Custom group. */
export type FramePresetSectionId = FramePresetGroupId | 'custom';

const DEFAULT_GROUP: FramePresetGroupId = 'desktop';
const INSPECTOR_GROUPS = FRAME_PRESET_GROUPS.toSorted(
  (a, b) => Number(b.id === DEFAULT_GROUP) - Number(a.id === DEFAULT_GROUP),
);

/**
 * The inspector's content while the frame tool is active: pick a size, get a
 * frame at the viewport centre.
 *
 * Groups use the raw ui-kit `Section` rather than `Properties.Section` because
 * the rows are full-bleed (they own their own horizontal padding so the hover
 * background spans the panel), which needs `bodyClassName`. `Properties.Section`
 * deliberately does not forward it: its job is property-field bodies with 12px
 * gutters.
 *
 * There is no outer collapsible wrapper: this panel IS the whole inspector in
 * this state, so collapsing it would hide everything for no benefit.
 */
export function FramePresetsPanel(): JSX.Element {
  const [expandedId, setExpandedId] = useState<FramePresetSectionId | null>(
    DEFAULT_GROUP,
  );
  const [query, setQuery] = useState('');

  const customPresets = useCustomFramePresets();

  const normalized = query.trim().toLowerCase();
  const searching = normalized.length > 0;
  const groups = visibleGroups(normalized);

  // Whether the Custom group still has something to show. The `!searching`
  // short-circuit is what keeps `matchesFramePreset` from being asked about an
  // empty query: `''` is a substring of every name, so it would answer `true`
  // for everything and hide the fact that filtering was skipped.
  const hasCustomMatch =
    !searching ||
    customPresets.some((preset) => matchesFramePreset(preset, normalized));

  // While searching, every rendered group is forced open, so the state `Section`
  // reports back is a constant `false`. It carries no information, and
  // honouring it would null the accordion while the section stays visually open:
  // a dead header that silently discards the state the query-clearing path
  // restores. Read the click for what it means instead ("this is the group I
  // care about") so clearing the query lands on the group the user was reading.
  const handleOpenChange = (id: FramePresetSectionId, next: boolean) => {
    if (searching) {
      setExpandedId(id);
      return;
    }
    setExpandedId(next ? id : null);
  };

  return (
    <>
      <InspectorHeader icon={<Frame size={14} />}>Create Frame</InspectorHeader>

      <label className='flex items-center gap-1.5 px-4'>
        <span className='sr-only'>Search sizes</span>
        <div
          className={`flex h-control w-full items-center gap-1.5 rounded-md px-2 ${FIELD_SURFACE_CLASS}`}
        >
          <Search size={11} className='shrink-0 text-app-label-muted' />
          <input
            type='text'
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder='Search sizes…'
            className='min-w-0 flex-1 bg-transparent text-control text-foreground placeholder:text-app-label-muted focus:outline-none'
          />
        </div>
      </label>

      {groups.map((group) => (
        <Section
          key={group.id}
          label={group.label}
          // While searching, the accordion is bypassed so every hit is visible
          // at once. Typing never touches `expandedId`, so clearing the query
          // returns to whatever the user had open, or to the group whose
          // header they clicked while filtered (see `handleOpenChange`).
          open={searching || expandedId === group.id}
          onOpenChange={(next) => handleOpenChange(group.id, next)}
          headerClassName='h-6 pl-4 pr-3'
          bodyClassName='px-2 pt-1'
        >
          {group.presets.map((preset) => (
            <FramePresetRow key={preset.id} preset={preset} />
          ))}
        </Section>
      ))}

      {/* The eighth group is a sibling of the mapped built-ins: `visibleGroups`
          returns the engine's closed `FramePresetGroup` list, whose ids cannot
          name a local group. */}
      <CustomFramePresetsSection
        open={expandedId === 'custom'}
        onOpenChange={(next) => handleOpenChange('custom', next)}
        query={normalized}
      />

      {/* `CustomFramePresetsSection` renders nothing while searching with no
          hits, so this is the single message shown when the WHOLE catalog
          misses, never a "nothing found" sitting above a found custom row. */}
      {groups.length === 0 && !hasCustomMatch && (
        <div className='px-4'>
          <Properties.EmptyState>No sizes match</Properties.EmptyState>
        </div>
      )}
    </>
  );
}

/**
 * The groups to render for a (normalized) query: everything when the query is
 * empty, otherwise only groups with at least one hit, each narrowed to its hits.
 */
function visibleGroups(normalized: string): readonly FramePresetGroup[] {
  if (normalized.length === 0) return INSPECTOR_GROUPS;

  return INSPECTOR_GROUPS.map((group) => ({
    ...group,
    presets: group.presets.filter((preset) =>
      matchesFramePreset(preset, normalized),
    ),
  })).filter((group) => group.presets.length > 0);
}
