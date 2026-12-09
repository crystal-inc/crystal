import { OverflowFadeText } from '@/shared/styles/OverflowFadeText';
import { useId, useState, type ComponentType } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Braces,
  Cursor,
  Download,
  Eye,
  EyeOff,
  Hand,
  Loader2,
  Minus,
  MoveVertical,
  RotateCw,
} from '@repo/ui-kit/icons';
import { IconButton } from '@repo/ui-kit/buttons/IconButton';
import { Tooltip } from '@repo/ui-kit/overlays';
import { InlineNotice } from '@repo/ui-kit/feedback/InlineNotice';
import { InputRow } from '@repo/ui-kit/inputs/InputRow';
import { PropertySelect } from '../components/PropertySelect';
import { useDraftEditor } from '@repo/ui-kit/hooks';
import { cn } from '@repo/ui-kit/utils/cn';
import {
  BEHAVIOR_KINDS,
  MAX_BEHAVIOR_CODE_BYTES,
  MAX_BEHAVIOR_TITLE_LENGTH,
  behaviorCodeByteLength,
  isBehaviorCodeWithinCap,
  type BehaviorEntry,
  type BehaviorKind,
  type BehaviorParamValue,
} from '@repo/engine/nodes';
import type { BehaviorEntryPatch } from '@/features/editor/core/operations/behavior/behaviorEntryList';
import type { BehaviorWarning } from '@/features/editor/core/operations/behavior/collectAggregatedBehavior';
import type { BehaviorTargetFrame } from '@/features/editor/core/hooks/useBehaviorEntries';
import type { BehaviorRewriteStatus } from '@/features/editor/core/stores/behaviorRewrite';
import { Properties } from '../index';
import { BehaviorDescriptionField } from './BehaviorDescriptionField';
import { BehaviorParamField } from './BehaviorParamField';

export const BEHAVIOR_KIND_LABELS: Record<BehaviorKind, string> = {
  hover: 'Hover',
  press: 'Press',
  scroll: 'Scroll',
  load: 'Load',
  always: 'Always',
  navigate: 'Navigate',
  custom: 'Custom',
};

const BEHAVIOR_KIND_ICONS: Record<
  BehaviorKind,
  ComponentType<{ size?: number; className?: string; 'aria-hidden'?: boolean }>
> = {
  hover: Cursor,
  press: Hand,
  scroll: MoveVertical,
  load: Download,
  always: RotateCw,
  navigate: ArrowRight,
  custom: Braces,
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

/** Shared by entry and aggregate rows that hold a dangling navigation target. */
export const MISSING_NAVIGATE_TARGET_WARNING = 'Navigate target missing';

/** The trigger an entry reacts to, as one small muted glyph; its name is the tooltip. */
export function BehaviorKindIcon({ kind }: { kind: BehaviorKind }) {
  const Icon = BEHAVIOR_KIND_ICONS[kind];
  return (
    <span className='flex shrink-0 items-center text-foreground-muted'>
      <Icon size={14} aria-hidden />
    </span>
  );
}

/** The row body shared by own and aggregated behavior: one input-height strip. */
export const BEHAVIOR_ROW_CLASS =
  'flex h-control w-full min-w-0 items-center gap-1.5 rounded-md px-2 text-left';

const TEXT_INPUT_CLASS =
  'min-w-0 flex-1 border-none bg-transparent text-control text-foreground outline-none';

const CODE_CLASS =
  'min-h-16 w-full resize-y rounded-md border-none p-1.5 font-mono text-caption text-foreground outline-none';

/**
 * One behavior entry, laid out like an Effect layer: the trigger glyph and the
 * title in one strip, enable / remove in the gutter. The strip is a disclosure:
 * opened, it shows the description (handed to the agent on Enter or Apply) and
 * the entry's params as ordinary property fields. Title, kind and code sit one
 * step further, behind a quiet "Code" disclosure.
 */
export function BehaviorEntryRow({
  index,
  entry,
  expanded,
  warning,
  targetFrames,
  rewrite,
  onToggleExpanded,
  onUpdate,
  onSetParam,
  onRewrite,
  onRemove,
}: {
  index: number;
  entry: BehaviorEntry;
  expanded: boolean;
  warning: BehaviorWarning | undefined;
  targetFrames: readonly BehaviorTargetFrame[];
  /** Where an agent rewrite of this entry stands; `null` when idle. */
  rewrite: { status: BehaviorRewriteStatus | null; available: boolean };
  onToggleExpanded: () => void;
  onUpdate: (patch: BehaviorEntryPatch) => void;
  onSetParam: (key: string, value: BehaviorParamValue) => void;
  onRewrite: (description: string) => void;
  onRemove: () => void;
}) {
  const [codeOpen, setCodeOpen] = useState(false);
  const position = index + 1;
  const name = entry.title || 'Untitled';
  const running = rewrite.status?.kind === 'running';
  const detailsId = useId();
  const frameId = entry.navigate?.frameId;
  const frameOptions = targetFrames.map(({ id, name: frameName }) => ({
    value: id,
    label: frameName,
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
                tooltip={entry.enabled ? 'Disable behavior' : 'Enable behavior'}
                ariaLabel={`${entry.enabled ? 'Disable' : 'Enable'} behavior ${position}`}
                onClick={() => onUpdate({ enabled: !entry.enabled })}
              />
              <IconButton
                icon={Minus}
                variant='compact'
                tooltip='Remove behavior'
                ariaLabel={`Remove behavior ${position}`}
                onClick={onRemove}
              />
            </>
          }
        >
          <Tooltip
            description={BEHAVIOR_KIND_LABELS[entry.kind]}
            size='compact'
          >
            <button
              type='button'
              aria-expanded={expanded}
              aria-busy={running || undefined}
              aria-controls={expanded ? detailsId : undefined}
              onClick={onToggleExpanded}
              className={cn(
                BEHAVIOR_ROW_CLASS,
                'cursor-pointer transition-colors hover:text-foreground',
                !entry.enabled && 'opacity-50',
              )}
              style={{ background: 'var(--panel-input-bg)' }}
            >
              <BehaviorKindIcon kind={entry.kind} />
              <OverflowFadeText className='min-w-0 flex-1 text-label text-foreground'>
                {name}
              </OverflowFadeText>
              {running && (
                <Loader2
                  size={12}
                  aria-hidden
                  className='shrink-0 animate-spin text-foreground-muted motion-reduce:animate-none'
                />
              )}
              {warning && (
                <AlertTriangle
                  size={12}
                  aria-hidden
                  className='shrink-0 text-danger'
                />
              )}
            </button>
          </Tooltip>
        </Properties.Field>

        {warning && (
          <Properties.Field>
            <span className='text-caption text-danger'>
              {MISSING_NAVIGATE_TARGET_WARNING}
            </span>
          </Properties.Field>
        )}

        {expanded && (
          <div id={detailsId} className='flex flex-col gap-1.5'>
            <BehaviorDescriptionField
              label={`Behavior ${position} description`}
              stored={entry.description ?? ''}
              running={running}
              editable={rewrite.available}
              onApply={onRewrite}
            />
            {rewrite.status?.kind === 'failed' && (
              <InlineNotice severity='error'>
                {rewrite.status.message}
              </InlineNotice>
            )}

            {entry.params?.map((param) => (
              <BehaviorParamField
                key={param.key}
                label={`Behavior ${position} ${param.label}`}
                param={param}
                onChange={(value) => onSetParam(param.key, value)}
              />
            ))}

            {entry.kind === 'navigate' && (
              <Properties.Field>
                <PropertySelect
                  aria-label={`Behavior ${position} target frame`}
                  value={frameId ?? ''}
                  placeholder='Choose a frame'
                  onChange={(id) => {
                    if (id && id !== frameId)
                      onUpdate({ navigate: { frameId: id } });
                  }}
                  options={frameOptions}
                  className='min-w-0 flex-1'
                />
              </Properties.Field>
            )}

            <div>
              <button
                type='button'
                aria-expanded={codeOpen}
                onClick={() => setCodeOpen((open) => !open)}
                className='flex cursor-pointer items-center gap-1 rounded text-caption text-foreground-muted transition-colors hover:text-foreground'
              >
                <Braces size={12} aria-hidden />
                Code
              </button>
            </div>
            {codeOpen && (
              <BehaviorCodeEditor
                position={position}
                entry={entry}
                onUpdate={onUpdate}
              />
            )}
          </div>
        )}
      </Properties.Stack>
    </div>
  );
}

/** Title, kind and the raw CSS / JS / HTML — what the agent writes, editable by hand. */
function BehaviorCodeEditor({
  position,
  entry,
  onUpdate,
}: {
  position: number;
  entry: BehaviorEntry;
  onUpdate: (patch: BehaviorEntryPatch) => void;
}) {
  const title = useDraftEditor<string>({
    external: entry.title,
    onCommit: (next) => {
      if (next !== entry.title) onUpdate({ title: next });
    },
  });
  return (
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
        <PropertySelect
          aria-label={`Behavior ${position} kind`}
          value={entry.kind}
          onChange={(kind) => {
            if (kind !== entry.kind) onUpdate({ kind: kind as BehaviorKind });
          }}
          options={KIND_OPTIONS}
          className='min-w-0 flex-1'
        />
      </Properties.Field>
      {CODE_FIELDS.map(({ field, label }) => (
        <BehaviorCodeField
          key={field}
          label={`Behavior ${position} ${label}`}
          placeholder={label}
          stored={entry[field] ?? ''}
          onCommit={(next) =>
            onUpdate({ [field]: next === '' ? undefined : next })
          }
        />
      ))}
    </>
  );
}

const BYTE_FORMAT = new Intl.NumberFormat('en-US');

/**
 * One code field: uncontrolled and keyed by the stored value, committing on
 * blur when changed. Its size is counted in the engine's own measure, and a
 * draft past the cap is kept on screen, marked, and never written.
 */
function BehaviorCodeField({
  label,
  placeholder,
  stored,
  onCommit,
}: {
  label: string;
  placeholder: string;
  stored: string;
  onCommit: (next: string) => void;
}) {
  // A draft belongs to the stored value it was typed over: once that changes
  // the field remounts on the new value; while it does not (a refused write)
  // the typed text and its count stay on screen.
  const [draft, setDraft] = useState<{ stored: string; value: string } | null>(
    null,
  );
  const value = draft?.stored === stored ? draft.value : stored;
  const withinCap = isBehaviorCodeWithinCap(value);
  const bytes = behaviorCodeByteLength(value);
  const countId = useId();
  return (
    <Properties.Field>
      <div className='flex w-full flex-col gap-0.5'>
        <textarea
          key={stored}
          aria-label={label}
          aria-invalid={!withinCap || undefined}
          aria-describedby={countId}
          placeholder={placeholder}
          defaultValue={stored}
          spellCheck={false}
          onChange={(event) =>
            setDraft({ stored, value: event.currentTarget.value })
          }
          onBlur={(event) => {
            const next = event.currentTarget.value;
            if (next !== stored && isBehaviorCodeWithinCap(next))
              onCommit(next);
          }}
          className={cn(
            CODE_CLASS,
            !withinCap && 'ring-1 ring-[var(--danger)]',
          )}
          style={{ background: 'var(--panel-input-bg)' }}
        />
        <span
          id={countId}
          className={cn(
            'text-caption tabular-nums',
            withinCap ? 'text-foreground-muted' : 'text-danger',
          )}
        >
          {withinCap
            ? `${BYTE_FORMAT.format(bytes)} / ${BYTE_FORMAT.format(MAX_BEHAVIOR_CODE_BYTES)} bytes`
            : `${BYTE_FORMAT.format(bytes)} / ${BYTE_FORMAT.format(MAX_BEHAVIOR_CODE_BYTES)} bytes — over the limit, not saved`}
        </span>
      </div>
    </Properties.Field>
  );
}
