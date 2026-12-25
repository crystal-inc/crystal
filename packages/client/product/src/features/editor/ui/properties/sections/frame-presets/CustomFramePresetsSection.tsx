import { cn } from '@repo/ui-kit/utils/cn';
import { FIELD_SURFACE_CLASS } from '@repo/ui-kit/inputs/fieldSurface';
import { useState, type JSX, type KeyboardEvent } from 'react';
import { Section } from '@repo/ui-kit/layout/Section';
import { SectionAddButton } from '@repo/ui-kit/buttons/SectionAddButton';
import type { CustomFramePresetInput } from '@/features/editor/core/stores/customFramePresets';
import {
  useCustomFramePresetActions,
  useCustomFramePresets,
} from '@/features/editor/core/hooks/useCustomFramePresets';
import { Properties } from '../../index';
import { FramePresetRow } from './FramePresetRow';
import { matchesFramePreset } from './framePresetSearch';

interface CustomFramePresetsSectionProps {
  open: boolean;
  onOpenChange: (next: boolean) => void;
  /** Already lowercased + trimmed. Empty string means "not searching". */
  query: string;
}

/**
 * The eighth group: sizes the user typed in themselves. Same row treatment as
 * the built-in groups, plus a draft row behind the header's `+` and a remove
 * affordance per saved row.
 *
 * It is a sibling of the built-in groups rather than an entry in their list
 * because the engine's catalog is closed domain data: `FramePresetGroupId` has
 * no `'custom'` member on purpose, and widening it would push a per-user
 * preference down into a package that must not know about one.
 */
export function CustomFramePresetsSection({
  open,
  onOpenChange,
  query,
}: CustomFramePresetsSectionProps): JSX.Element | null {
  const presets = useCustomFramePresets();
  const { addPreset, removePreset } = useCustomFramePresetActions();
  const [draftOpen, setDraftOpen] = useState(false);

  // An empty query means "not searching", so the list is passed through
  // untouched. `matchesFramePreset` is never asked about an empty query: `''` is
  // a substring of every name, so it would answer `true` for everything and the
  // distinction would be invisible until someone reordered the branches.
  const searching = query.length > 0;
  const visible = searching
    ? presets.filter((preset) => matchesFramePreset(preset, query))
    : presets;

  const filteredAway = searching && visible.length === 0;
  /** Whether the rows and the draft row are on screen at all. */
  const bodyShowing = !filteredAway && (searching || open);

  // The draft row is one of `Section`'s children, and `Section` renders its body
  // only while open, so collapsing the group, or filtering it away below,
  // UNMOUNTS the form while this component (which owns the flag) stays mounted.
  // The flag has to be brought back in step with the body it describes, or
  // reopening the group shows an empty form nobody asked for, on top of values
  // that were silently discarded, and that invisible form also suppresses the
  // `No custom sizes` line for a user who has no saved sizes.
  //
  // Reset during render rather than from an effect: it is a state/props
  // contradiction, not a side effect, so it is resolved before anything is
  // painted. Deriving it from `bodyShowing` also covers every way the body can
  // go away at once. There is no per-exit reset to forget when a new one
  // appears.
  if (draftOpen && !bodyShowing) setDraftOpen(false);

  // A searching group with no hits disappears entirely, exactly like the
  // built-in groups: a lone "Custom / No sizes match" header sitting below a
  // filtered list would read as a broken group rather than an empty one.
  if (filteredAway) return null;

  return (
    <Section
      label='Custom'
      open={bodyShowing}
      onOpenChange={onOpenChange}
      headerClassName='h-6 pl-4 pr-3'
      bodyClassName='px-2 pt-1'
      action={
        <SectionAddButton
          label='Add custom size'
          onClick={() => {
            // `Section` swallows clicks on its action slot, so the group is
            // expanded here explicitly: one click both opens the group and
            // starts the entry.
            onOpenChange(true);
            setDraftOpen(true);
          }}
        />
      }
    >
      {draftOpen && (
        <CustomFramePresetDraftRow
          onCommit={(input) => {
            addPreset(input);
            setDraftOpen(false);
          }}
          onCancel={() => setDraftOpen(false)}
        />
      )}

      {visible.map((preset) => (
        <FramePresetRow
          key={preset.id}
          preset={preset}
          onRemove={() => removePreset(preset.id)}
        />
      ))}

      {visible.length === 0 && !draftOpen && (
        <div className='px-3'>
          <Properties.EmptyState>No custom sizes</Properties.EmptyState>
        </div>
      )}
    </Section>
  );
}

/** The draft fields that hold a dimension, and so can be flagged as unusable. */
type DraftDimension = 'width' | 'height';

/**
 * Name / width / height entry for a new custom size.
 *
 * Three local state slots rather than `useDraftEditor`: that hook models
 * "mirror an external value, commit on blur", and a create form has no external
 * value to mirror.
 *
 * The validation here is for FEEDBACK (keep the draft open, mark the offending
 * field) not for data integrity. `addPreset` rejects an unusable size on its
 * own, and does so silently, so the message has to be decided before the call.
 */
function CustomFramePresetDraftRow({
  onCommit,
  onCancel,
}: {
  onCommit: (input: CustomFramePresetInput) => void;
  onCancel: () => void;
}): JSX.Element {
  const [name, setName] = useState('');
  const [width, setWidth] = useState('');
  const [height, setHeight] = useState('');
  const [invalid, setInvalid] = useState<DraftDimension | null>(null);

  /**
   * Drops the marker only when it belongs to the field being edited: typing a
   * height must not clear a "this width is unusable" flag while the width is
   * still unusable.
   */
  const clearMarker = (field: DraftDimension) =>
    setInvalid((current) => (current === field ? null : current));

  const commit = () => {
    const parsedWidth = toPositiveNumber(width);
    if (parsedWidth === null) {
      setInvalid('width');
      return;
    }
    const parsedHeight = toPositiveNumber(height);
    if (parsedHeight === null) {
      setInvalid('height');
      return;
    }

    setInvalid(null);
    // An unnamed size is named after itself rather than rejected: the dimensions
    // are the only thing the user typed, and they are a perfectly good label.
    onCommit({
      name: name.trim() || `${parsedWidth} × ${parsedHeight}`,
      width: parsedWidth,
      height: parsedHeight,
    });
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      commit();
      return;
    }
    if (event.key === 'Escape') {
      event.preventDefault();
      onCancel();
    }
  };

  return (
    <div className='flex h-8 w-full items-center gap-2 px-2'>
      <DraftField
        label='Name'
        value={name}
        placeholder='Name'
        autoFocus
        onChange={setName}
        onKeyDown={handleKeyDown}
        className='min-w-0 flex-1'
      />
      <DraftField
        label='Width'
        value={width}
        placeholder='W'
        invalid={invalid === 'width'}
        onChange={(next) => {
          setWidth(next);
          clearMarker('width');
        }}
        onKeyDown={handleKeyDown}
        className='w-11 shrink-0'
      />
      <DraftField
        label='Height'
        value={height}
        placeholder='H'
        invalid={invalid === 'height'}
        onChange={(next) => {
          setHeight(next);
          clearMarker('height');
        }}
        onKeyDown={handleKeyDown}
        className='w-11 shrink-0'
      />
    </div>
  );
}

/**
 * One field of the draft row.
 *
 * The `aria-label` is the field's ONLY accessible name: a 280px panel has no
 * room for visible labels, and an input without a name is an a11y defect. It is
 * a real requirement, not test scaffolding.
 */
function DraftField({
  label,
  value,
  placeholder,
  invalid,
  autoFocus,
  onChange,
  onKeyDown,
  className,
}: {
  label: string;
  value: string;
  placeholder: string;
  invalid?: boolean;
  /** Explicit rather than derived from `label`: focus is behaviour, and reading
   *  it off a display string breaks silently the day the label is reworded. */
  autoFocus?: boolean;
  onChange: (next: string) => void;
  onKeyDown: (event: KeyboardEvent<HTMLInputElement>) => void;
  className?: string;
}): JSX.Element {
  return (
    <input
      type='text'
      aria-label={label}
      aria-invalid={invalid || undefined}
      autoFocus={autoFocus}
      value={value}
      placeholder={placeholder}
      onChange={(event) => onChange(event.target.value)}
      onKeyDown={onKeyDown}
      className={cn(
        'h-control rounded-md px-2 text-control text-foreground placeholder:text-app-label-muted focus:outline-none',
        FIELD_SURFACE_CLASS,
        invalid && 'ring-1 ring-danger',
        className,
      )}
    />
  );
}

/** `null` for anything that is not a usable dimension. */
function toPositiveNumber(raw: string): number | null {
  const trimmed = raw.trim();
  if (trimmed.length === 0) return null;
  const parsed = Number(trimmed);
  if (!Number.isFinite(parsed) || parsed <= 0) return null;
  return parsed;
}
