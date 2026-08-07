import { useState, type JSX, type KeyboardEvent } from 'react';
import { Section } from '@repo/ui-kit/layout/Section';
import { SectionAddButton } from '@repo/ui-kit/buttons/SectionAddButton';
import {
  useCustomFramePresetsStore,
  type CustomFramePresetInput,
} from '@/features/editor/core/stores/customFramePresets';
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
 * because the engine's catalog is closed domain data — `FramePresetGroupId` has
 * no `'custom'` member on purpose, and widening it would push a per-user
 * preference down into a package that must not know about one.
 */
export function CustomFramePresetsSection({
  open,
  onOpenChange,
  query,
}: CustomFramePresetsSectionProps): JSX.Element | null {
  const presets = useCustomFramePresetsStore((state) => state.presets);
  const addPreset = useCustomFramePresetsStore((state) => state.addPreset);
  const removePreset = useCustomFramePresetsStore(
    (state) => state.removePreset,
  );
  const [draftOpen, setDraftOpen] = useState(false);

  // An empty query means "not searching", so the list is passed through
  // untouched. `matchesFramePreset` is never asked about an empty query: `''` is
  // a substring of every name, so it would answer `true` for everything and the
  // distinction would be invisible until someone reordered the branches.
  const searching = query.length > 0;
  const visible = searching
    ? presets.filter((preset) => matchesFramePreset(preset, query))
    : presets;

  // A searching group with no hits disappears entirely, exactly like the
  // built-in groups — a lone "Custom / No sizes match" header sitting below a
  // filtered list would read as a broken group rather than an empty one.
  if (searching && visible.length === 0) return null;

  return (
    <Section
      label='Custom'
      open={searching || open}
      onOpenChange={onOpenChange}
      bodyClassName='pb-1'
      action={
        <SectionAddButton
          label='Add custom size'
          onClick={() => {
            // `Section` swallows clicks on its action slot, so the group is
            // expanded here explicitly — one click both opens the group and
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

/**
 * Name / width / height entry for a new custom size.
 *
 * Three local state slots rather than `useDraftEditor`: that hook models
 * "mirror an external value, commit on blur", and a create form has no external
 * value to mirror.
 *
 * The validation here is for FEEDBACK — keep the draft open, mark the offending
 * field — not for data integrity. `addPreset` rejects an unusable size on its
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
  const [invalid, setInvalid] = useState<'width' | 'height' | null>(null);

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
    <div className='flex h-7 w-full items-center gap-1 px-3'>
      <DraftField
        label='Name'
        value={name}
        placeholder='Name'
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
          setInvalid(null);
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
          setInvalid(null);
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
 * The `aria-label` is the field's ONLY accessible name: a 264px panel has no
 * room for visible labels, and an input without a name is an a11y defect. It is
 * a real requirement, not test scaffolding.
 */
function DraftField({
  label,
  value,
  placeholder,
  invalid,
  onChange,
  onKeyDown,
  className,
}: {
  label: string;
  value: string;
  placeholder: string;
  invalid?: boolean;
  onChange: (next: string) => void;
  onKeyDown: (event: KeyboardEvent<HTMLInputElement>) => void;
  className?: string;
}): JSX.Element {
  return (
    <input
      type='text'
      aria-label={label}
      aria-invalid={invalid || undefined}
      autoFocus={label === 'Name'}
      value={value}
      placeholder={placeholder}
      onChange={(event) => onChange(event.target.value)}
      onKeyDown={onKeyDown}
      className={`h-6 rounded px-1.5 text-label text-foreground placeholder:text-app-label-muted focus:outline-none ${invalid ? 'ring-1 ring-danger' : ''} ${className ?? ''}`}
      style={{ background: 'var(--panel-input-bg)' }}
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
