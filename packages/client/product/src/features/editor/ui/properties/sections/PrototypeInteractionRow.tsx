import { OverflowFadeText } from '@/shared/styles/OverflowFadeText';
import { useId, useState, type ReactNode } from 'react';
import {
  AlertTriangle,
  ChevronDown,
  ChevronRight,
  Clock,
  Cursor,
  Minus,
} from '@repo/ui-kit/icons';
import { IconButton } from '@repo/ui-kit/buttons/IconButton';
import { SegmentedControl } from '@repo/ui-kit/inputs/SegmentedControl';
import { Toggle } from '@repo/ui-kit/inputs/Toggle';
import { cn } from '@repo/ui-kit/utils/cn';
import {
  DEFAULT_PROTOTYPE_DIRECTION,
  MAX_PROTOTYPE_DELAY_MS,
  prototypeActionTarget,
  MAX_PROTOTYPE_DURATION_MS,
  type PrototypeAction,
  type PrototypeDirection,
  type PrototypeEasing,
  type PrototypeInteraction,
  type PrototypeOverlayPosition,
  type PrototypeTransition,
  type PrototypeTransitionKind,
} from '@repo/engine/nodes';
import {
  prototypeActionOfKind,
  prototypeTriggerOfKind,
  type PrototypeTriggerKind,
  type PrototypeActionKind,
  type PrototypeInteractionPatch,
} from '@/features/editor/core/operations/prototype/prototypeInteractionList';
import type { PrototypeScreen } from '@/features/editor/core/operations/prototype/prototypeScreens';
import { PropertySelect } from '../components/PropertySelect';
import { PropertyInput } from '../inputs';
import { Properties } from '../index';
import {
  DIRECTION_ARROWS,
  DIRECTION_LABELS,
  prototypeInteractionSentence,
  TRANSITION_LABELS,
} from './prototypeInteractionSentence';

/** The action segments: short labels, the full name read by assistive tech. */
const ACTION_SEGMENTS: {
  value: PrototypeActionKind;
  content: string;
  ariaLabel: string;
}[] = [
  { value: 'navigate', content: 'Navigate', ariaLabel: 'Navigate to' },
  { value: 'open-overlay', content: 'Overlay', ariaLabel: 'Open overlay' },
  { value: 'back', content: 'Back', ariaLabel: 'Back' },
  { value: 'close-overlay', content: 'Close', ariaLabel: 'Close overlay' },
];

const TRIGGER_OPTIONS = [
  { value: 'click', label: 'On click' },
  { value: 'after-delay', label: 'After delay' },
];

const TRANSITION_OPTIONS = (
  Object.keys(TRANSITION_LABELS) as PrototypeTransitionKind[]
).map((value) => ({ value, label: TRANSITION_LABELS[value] }));

const DIRECTIONS: PrototypeDirection[] = ['left', 'right', 'up', 'down'];

const EASING_OPTIONS: { value: PrototypeEasing; label: string }[] = [
  { value: 'ease-out', label: 'Ease out' },
  { value: 'ease-in', label: 'Ease in' },
  { value: 'ease-in-out', label: 'Ease in and out' },
  { value: 'linear', label: 'Linear' },
];

const POSITION_SEGMENTS: {
  value: PrototypeOverlayPosition;
  content: string;
}[] = [
  { value: 'top', content: 'Top' },
  { value: 'center', content: 'Center' },
  { value: 'bottom', content: 'Bottom' },
];

const ROW_CLASS =
  'flex h-control w-full min-w-0 items-center gap-1.5 rounded-md px-2 text-left';

/**
 * One interaction, laid out like an Effect layer. Collapsed, it is one
 * sentence — trigger → where it leads, then how it arrives — with remove in the
 * gutter. Opened (one at a time, the view's focused interaction), it edits the
 * trigger, the action as a segmented choice, the destination, an overlay's
 * placement, and behind a disclosure the animation.
 */
export function PrototypeInteractionRow({
  interaction,
  screens,
  fallbackTarget,
  expanded,
  readOnly,
  onToggleExpanded,
  onUpdate,
  onUpdateLive,
  onRemove,
}: {
  interaction: PrototypeInteraction;
  screens: readonly PrototypeScreen[];
  /** Where a switch to navigate / open overlay leads when no frame was chosen yet. */
  fallbackTarget: string | null;
  expanded: boolean;
  readOnly: boolean;
  onToggleExpanded: () => void;
  onUpdate: (patch: PrototypeInteractionPatch) => void;
  onUpdateLive: (patch: PrototypeInteractionPatch) => void;
  onRemove: () => void;
}) {
  const detailsId = useId();
  const { trigger, action } = interaction;
  const sentence = prototypeInteractionSentence(interaction, screens);
  const TriggerIcon = trigger.kind === 'click' ? Cursor : Clock;

  return (
    <div role='group' aria-label={sentence.label}>
      <Properties.Stack gap='1.5'>
        <Properties.Field
          gutter={
            readOnly ? undefined : (
              <IconButton
                icon={Minus}
                variant='compact'
                tooltip='Remove interaction'
                ariaLabel={`Remove interaction: ${sentence.label}`}
                onClick={onRemove}
              />
            )
          }
        >
          <button
            type='button'
            aria-expanded={expanded}
            aria-controls={expanded ? detailsId : undefined}
            onClick={onToggleExpanded}
            className={cn(
              ROW_CLASS,
              'cursor-pointer transition-colors hover:text-foreground',
              expanded && 'ring-1 ring-inset ring-[var(--panel-border)]',
            )}
            style={{ background: 'var(--panel-input-bg)' }}
          >
            <span className='flex shrink-0 items-center text-foreground-muted'>
              <TriggerIcon size={14} aria-hidden />
            </span>
            <OverflowFadeText
              className={cn(
                'min-w-0 flex-1 text-label',
                sentence.broken ? 'text-danger' : 'text-foreground',
              )}
            >
              {`${sentence.trigger} → ${sentence.target}`}
            </OverflowFadeText>
            {sentence.broken && (
              <AlertTriangle
                size={12}
                aria-hidden
                className='shrink-0 text-danger'
              />
            )}
            {sentence.animation && (
              <span className='shrink-0 text-label text-foreground-muted'>
                {sentence.animation}
              </span>
            )}
          </button>
        </Properties.Field>

        {expanded && (
          <div id={detailsId} className='flex flex-col gap-1.5'>
            <InteractionField label='Trigger'>
              <PropertySelect
                aria-label='Trigger'
                value={trigger.kind}
                disabled={readOnly}
                options={TRIGGER_OPTIONS}
                onChange={(kind) => {
                  if (kind === trigger.kind) return;
                  onUpdate({
                    trigger: prototypeTriggerOfKind(
                      kind as PrototypeTriggerKind,
                      trigger,
                    ),
                  });
                }}
                className='min-w-0 flex-1'
              />
            </InteractionField>
            {trigger.kind === 'after-delay' && (
              <Properties.Field>
                <PropertyInput
                  label='Delay'
                  ariaLabel='Delay'
                  value={trigger.delayMs}
                  suffix='ms'
                  min={0}
                  max={MAX_PROTOTYPE_DELAY_MS}
                  step={100}
                  readOnly={readOnly}
                  onChange={(delayMs) =>
                    onUpdateLive({ trigger: { kind: 'after-delay', delayMs } })
                  }
                />
              </Properties.Field>
            )}

            <InteractionField label='Action'>
              <SegmentedControl<PrototypeActionKind>
                ariaLabel='Action'
                className='min-w-0 flex-1'
                value={action.kind}
                options={actionSegments(action, fallbackTarget, readOnly)}
                onChange={(kind) => {
                  const next = prototypeActionOfKind(
                    kind,
                    action,
                    fallbackTarget,
                  );
                  if (next && next !== action) onUpdate({ action: next });
                }}
              />
            </InteractionField>

            {(action.kind === 'navigate' || action.kind === 'open-overlay') && (
              <>
                <InteractionField label='Destination'>
                  <PropertySelect
                    aria-label='Destination'
                    value={action.frameId}
                    disabled={readOnly}
                    placeholder='Choose a frame'
                    options={destinationOptions(screens, action.frameId)}
                    onChange={(frameId) => {
                      if (frameId && frameId !== action.frameId)
                        onUpdate({ action: { ...action, frameId } });
                    }}
                    className='min-w-0 flex-1'
                  />
                </InteractionField>
                {action.kind === 'open-overlay' && (
                  <>
                    <InteractionField label='Position'>
                      <SegmentedControl<PrototypeOverlayPosition>
                        ariaLabel='Overlay position'
                        className='min-w-0 flex-1'
                        value={action.position}
                        options={POSITION_SEGMENTS.map((segment) => ({
                          ...segment,
                          disabled: readOnly,
                        }))}
                        onChange={(position) => {
                          if (position !== action.position)
                            onUpdate({ action: { ...action, position } });
                        }}
                      />
                    </InteractionField>
                    <InteractionField label='Close outside'>
                      <Toggle
                        aria-label='Closes on a click outside'
                        checked={action.closeOnOutsideClick}
                        disabled={readOnly}
                        onChange={(closeOnOutsideClick) =>
                          onUpdate({
                            action: { ...action, closeOnOutsideClick },
                          })
                        }
                      />
                    </InteractionField>
                  </>
                )}
                <TransitionEditor
                  transition={action.transition}
                  readOnly={readOnly}
                  onChange={(transition, live) =>
                    (live ? onUpdateLive : onUpdate)({
                      action: { ...action, transition },
                    })
                  }
                />
              </>
            )}
          </div>
        )}
      </Properties.Stack>
    </div>
  );
}

/** Every action; one that needs a frame is offered only when there is a frame to lead to. */
function actionSegments(
  action: PrototypeAction,
  fallbackTarget: string | null,
  readOnly: boolean,
) {
  const hasFrame =
    prototypeActionTarget(action) !== null || fallbackTarget !== null;
  return ACTION_SEGMENTS.map((segment) => ({
    ...segment,
    tooltip: segment.ariaLabel,
    disabled:
      readOnly ||
      (!hasFrame &&
        (segment.value === 'navigate' || segment.value === 'open-overlay')),
  }));
}

function destinationOptions(
  screens: readonly PrototypeScreen[],
  current: string,
) {
  const options = screens.map(({ id, name }) => ({ value: id, label: name }));
  if (!screens.some(({ id }) => id === current)) {
    options.push({ value: current, label: 'Missing frame' });
  }
  return options;
}

/** `Push · 300 ms`, or `Instant`: what the closed disclosure says. */
function transitionSummary(transition: PrototypeTransition): string {
  return transition.kind === 'instant'
    ? TRANSITION_LABELS.instant
    : `${TRANSITION_LABELS[transition.kind]} · ${transition.durationMs} ms`;
}

/**
 * How the destination arrives, behind a disclosure that starts closed: the
 * animation, its direction (slide and push), duration and easing.
 */
function TransitionEditor({
  transition,
  readOnly,
  onChange,
}: {
  transition: PrototypeTransition;
  readOnly: boolean;
  /** `live` for a scrubbed duration: preview, then one undo step on release. */
  onChange: (transition: PrototypeTransition, live: boolean) => void;
}) {
  const [open, setOpen] = useState(false);
  const detailsId = useId();
  const moves = transition.kind === 'slide-in' || transition.kind === 'push';
  const Chevron = open ? ChevronDown : ChevronRight;
  return (
    <>
      <Properties.Field>
        <button
          type='button'
          aria-expanded={open}
          aria-controls={open ? detailsId : undefined}
          onClick={() => setOpen((value) => !value)}
          className='flex h-control w-full min-w-0 cursor-pointer items-center gap-1.5 text-left'
        >
          <Chevron size={12} aria-hidden className='text-foreground-muted' />
          <Properties.Label className='shrink-0'>Animation</Properties.Label>
          <OverflowFadeText className='min-w-0 flex-1 text-right text-label text-foreground-muted'>
            {transitionSummary(transition)}
          </OverflowFadeText>
        </button>
      </Properties.Field>
      {open && (
        <div id={detailsId} className='flex flex-col gap-1.5'>
          <InteractionField label='Type'>
            <PropertySelect
              aria-label='Animation'
              value={transition.kind}
              disabled={readOnly}
              options={TRANSITION_OPTIONS}
              onChange={(kind) => {
                if (kind !== transition.kind)
                  onChange(
                    { ...transition, kind: kind as PrototypeTransitionKind },
                    false,
                  );
              }}
              className='min-w-0 flex-1'
            />
          </InteractionField>
          {moves && (
            <InteractionField label='Direction'>
              <SegmentedControl<PrototypeDirection>
                ariaLabel='Direction'
                className='min-w-0 flex-1'
                value={transition.direction ?? DEFAULT_PROTOTYPE_DIRECTION}
                options={DIRECTIONS.map((direction) => ({
                  value: direction,
                  content: DIRECTION_ARROWS[direction],
                  ariaLabel: DIRECTION_LABELS[direction],
                  tooltip: DIRECTION_LABELS[direction],
                  disabled: readOnly,
                }))}
                onChange={(direction) =>
                  onChange({ ...transition, direction }, false)
                }
              />
            </InteractionField>
          )}
          {transition.kind !== 'instant' && (
            <>
              <Properties.Field>
                <PropertyInput
                  label='Duration'
                  ariaLabel='Duration'
                  value={transition.durationMs}
                  suffix='ms'
                  min={0}
                  max={MAX_PROTOTYPE_DURATION_MS}
                  step={50}
                  readOnly={readOnly}
                  onChange={(durationMs) =>
                    onChange({ ...transition, durationMs }, true)
                  }
                />
              </Properties.Field>
              <InteractionField label='Easing'>
                <PropertySelect
                  aria-label='Easing'
                  value={transition.easing}
                  disabled={readOnly}
                  options={EASING_OPTIONS}
                  onChange={(easing) =>
                    onChange(
                      { ...transition, easing: easing as PrototypeEasing },
                      false,
                    )
                  }
                  className='min-w-0 flex-1'
                />
              </InteractionField>
            </>
          )}
        </div>
      )}
    </>
  );
}

/** A labelled editor row: the setting's name on the left, its control on the right. */
function InteractionField({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) {
  return (
    <Properties.Field>
      <div className='flex min-w-0 items-center gap-1.5'>
        <Properties.Label className='w-20 shrink-0'>{label}</Properties.Label>
        <div className='flex min-w-0 flex-1 items-center justify-end'>
          {children}
        </div>
      </div>
    </Properties.Field>
  );
}
