import { useState } from 'react';
import {
  AlertTriangle,
  Eye,
  EyeOff,
  Minus,
  SlidersHorizontal,
} from '@repo/ui-kit/icons';
import { IconButton } from '@repo/ui-kit/buttons/IconButton';
import { InputRow } from '@repo/ui-kit/inputs/InputRow';
import { Select } from '@repo/ui-kit/inputs/Select';
import { useDraftEditor } from '@repo/ui-kit/hooks';
import { cn } from '@repo/ui-kit/utils/cn';
import {
  BEHAVIOR_KINDS,
  MAX_BEHAVIOR_TITLE_LENGTH,
  type BehaviorEntry,
  type BehaviorKind,
} from '@repo/engine/nodes';
import type { BehaviorEntryPatch } from '@/features/editor/core/operations/behavior/behaviorEntryList';
import type { BehaviorWarning } from '@/features/editor/core/operations/behavior/collectAggregatedBehavior';
import type { BehaviorTargetFrame } from '@/features/editor/core/hooks/useBehaviorEntries';
import { Properties } from '../index';
import { PANEL_TOGGLE_ACTIVE_CLASS } from '../components/PanelToggleButton';

export const BEHAVIOR_KIND_LABELS: Record<BehaviorKind, string> = {
  hover: 'Hover',
  press: 'Press',
  scroll: 'Scroll',
  load: 'Load',
  always: 'Always',
  navigate: 'Navigate',
  custom: 'Custom',
};

const KIND_OPTIONS = BEHAVIOR_KINDS.map((kind) => ({
  value: kind,
  label: BEHAVIOR_KIND_LABELS[kind],
}));

const CODE_FIELDS = [
  { field: 'css', label: 'CSS' },
  { field: 'js', label: 'JS' },
  { field: 'html', label: 'HTML' },
] as const;

/** The words a warning shows; shared by entry and aggregate rows. */
export function behaviorWarningText(warning: BehaviorWarning): string {
  return warning.kind === 'missing-navigate-target'
    ? 'Navigate target missing'
    : warning.message;
}

/** The kind as a small tag beside a title. */
export function BehaviorKindTag({ kind }: { kind: BehaviorKind }) {
  return (
    <span
      className='shrink-0 rounded px-1 text-caption text-foreground-muted'
      style={{ background: 'var(--panel-input-bg)' }}
    >
      {BEHAVIOR_KIND_LABELS[kind]}
    </span>
  );
}

const TEXT_INPUT_CLASS =
  'min-w-0 flex-1 border-none bg-transparent text-control text-foreground outline-none';

const CODE_CLASS =
  'min-h-16 w-full resize-y rounded-md border-none p-1.5 font-mono text-caption text-foreground outline-none';

/**
 * One behavior entry, laid out like an Effect row: its kind and title in one
 * line, enable / remove in the gutter, and — once opened — the fields
 * underneath. Code fields commit on blur, never on Enter: code is multiline.
 */
export function BehaviorEntryRow({
  index,
  entry,
  warning,
  targetFrames,
  onUpdate,
  onRemove,
}: {
  index: number;
  entry: BehaviorEntry;
  warning: BehaviorWarning | undefined;
  targetFrames: readonly BehaviorTargetFrame[];
  onUpdate: (patch: BehaviorEntryPatch) => void;
  onRemove: () => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const position = index + 1;
  const title = useDraftEditor<string>({
    external: entry.title,
    onCommit: (next) => {
      if (next !== entry.title) onUpdate({ title: next });
    },
  });
  const frameId = entry.navigate?.frameId;
  const frameOptions = targetFrames.map(({ id, name }) => ({
    value: id,
    label: name,
  }));
  if (frameId && !targetFrames.some(({ id }) => id === frameId)) {
    frameOptions.push({ value: frameId, label: 'Missing frame' });
  }

  return (
    <div role='group' aria-label={`Behavior ${position}`}>
      <Properties.Stack gap='1.5'>
        <Properties.Field
          gutter={
            <>
              <IconButton
                icon={entry.enabled ? Eye : EyeOff}
                variant='compact'
                ariaLabel={`${entry.enabled ? 'Disable' : 'Enable'} behavior ${position}`}
                onClick={() => onUpdate({ enabled: !entry.enabled })}
              />
              <IconButton
                icon={Minus}
                variant='compact'
                ariaLabel={`Remove behavior ${position}`}
                onClick={onRemove}
              />
            </>
          }
        >
          <div
            className={cn(
              'flex min-w-0 items-center gap-1.5',
              !entry.enabled && 'opacity-50',
            )}
          >
            <button
              type='button'
              aria-label={`Behavior ${position} details`}
              aria-pressed={expanded}
              title='Behavior settings'
              onClick={() => setExpanded((value) => !value)}
              className={cn(
                'flex size-control shrink-0 cursor-pointer items-center justify-center rounded-md text-foreground-muted transition-colors hover:text-foreground',
                expanded && PANEL_TOGGLE_ACTIVE_CLASS,
              )}
              style={
                expanded ? undefined : { background: 'var(--panel-input-bg)' }
              }
            >
              <SlidersHorizontal size={14} />
            </button>
            <BehaviorKindTag kind={entry.kind} />
            <span className='min-w-0 flex-1 truncate text-label text-foreground'>
              {entry.title || 'Untitled'}
            </span>
            {warning && (
              <AlertTriangle
                size={12}
                aria-hidden
                className='shrink-0 text-danger'
              />
            )}
          </div>
        </Properties.Field>

        {warning && (
          <Properties.Field>
            <span className='text-caption text-danger'>
              {behaviorWarningText(warning)}
            </span>
          </Properties.Field>
        )}

        {expanded && (
          <>
            <Properties.Field>
              <InputRow>
                <input
                  {...title.bindings}
                  aria-label={`Behavior ${position} title`}
                  placeholder='Title'
                  maxLength={MAX_BEHAVIOR_TITLE_LENGTH}
                  className={TEXT_INPUT_CLASS}
                />
              </InputRow>
            </Properties.Field>
            <Properties.Field>
              <Select
                aria-label={`Behavior ${position} kind`}
                value={entry.kind}
                onChange={(kind) => {
                  if (kind !== entry.kind) onUpdate({ kind: kind as BehaviorKind });
                }}
                options={KIND_OPTIONS}
                className='min-w-0 flex-1'
              />
            </Properties.Field>
            {entry.kind === 'navigate' && (
              <Properties.Field>
                <Select
                  aria-label={`Behavior ${position} target frame`}
                  value={frameId ?? ''}
                  placeholder='Choose a frame'
                  onChange={(id) => {
                    if (id && id !== frameId) onUpdate({ navigate: { frameId: id } });
                  }}
                  options={frameOptions}
                  className='min-w-0 flex-1'
                />
              </Properties.Field>
            )}
            {CODE_FIELDS.map(({ field, label }) => {
              const stored = entry[field] ?? '';
              return (
                <Properties.Field key={field}>
                  <textarea
                    key={stored}
                    aria-label={`Behavior ${position} ${label}`}
                    placeholder={label}
                    defaultValue={stored}
                    spellCheck={false}
                    onBlur={(event) => {
                      const next = event.currentTarget.value;
                      if (next !== stored)
                        onUpdate({ [field]: next === '' ? undefined : next });
                    }}
                    className={CODE_CLASS}
                    style={{ background: 'var(--panel-input-bg)' }}
                  />
                </Properties.Field>
              );
            })}
          </>
        )}
      </Properties.Stack>
    </div>
  );
}
