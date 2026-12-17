import { ArrowLeft, MousePointer2, RotateCw, X } from '@repo/ui-kit/icons';
import { Select } from '@repo/ui-kit/inputs/Select';
import { Toolbar } from '@/features/editor/ui/toolbar';

/** A flow the switcher offers: its start screen and its name. */
export interface PrototypePlayerHudFlow {
  readonly frameId: string;
  readonly name: string;
}

export interface PrototypePlayerHudProps {
  /** The flow being played (its start screen and name). */
  readonly flow: PrototypePlayerHudFlow;
  /** Every flow on the page; the switcher shows only with two or more. */
  readonly flows: readonly PrototypePlayerHudFlow[];
  readonly screenName: string;
  /** Screens deep from the flow start, 1 on the start. */
  readonly step: number;
  readonly canGoBack: boolean;
  readonly hotspotsShown: boolean;
  readonly onSwitchFlow: (frameId: string) => void;
  readonly onBack: () => void;
  readonly onRestart: () => void;
  readonly onToggleHotspots: () => void;
  readonly onShowInEditor: () => void;
  readonly onExit: () => void;
}

/**
 * The player's controls while a prototype plays, in the place of the editing
 * tools: the flow (a switcher when the page has several), Back, the screen on
 * show and how deep it is, Restart, the hotspot outline toggle, Show in editor
 * and Exit. Structure only — the template supplies the state and the actions.
 */
export function PrototypePlayerHud({
  flow,
  flows,
  screenName,
  step,
  canGoBack,
  hotspotsShown,
  onSwitchFlow,
  onBack,
  onRestart,
  onToggleHotspots,
  onShowInEditor,
  onExit,
}: PrototypePlayerHudProps) {
  const switchable =
    flows.length > 1 && flows.some((other) => other.frameId === flow.frameId);
  return (
    <div
      role='toolbar'
      aria-label='Prototype player'
      className='relative z-50 flex items-center gap-2'
    >
      <Toolbar.Bar className='gap-1'>
        {switchable ? (
          <Select
            aria-label='Flow'
            appearance='plain'
            menuSurface='toolbar'
            className='max-w-[200px]'
            value={flow.frameId}
            options={flows.map((option) => ({
              value: option.frameId,
              label: option.name,
            }))}
            onChange={onSwitchFlow}
          />
        ) : (
          <span
            className='max-w-[200px] truncate px-3 text-label font-medium text-foreground'
            title={flow.name}
          >
            {flow.name}
          </span>
        )}
        <Toolbar.Separator />
        <Toolbar.Button
          label='Back'
          shortcut={['←']}
          disabled={!canGoBack}
          onClick={onBack}
        >
          <ArrowLeft size={16} />
        </Toolbar.Button>
        <span
          className='flex max-w-[220px] items-baseline gap-1.5 px-2 text-label'
          title={screenName}
        >
          <span className='truncate font-medium text-foreground'>
            {screenName}
          </span>
          <span
            className='shrink-0 tabular-nums text-foreground-muted'
            aria-label={`Screen ${step}`}
          >
            · {step}
          </span>
        </span>
        <Toolbar.Button label='Restart' shortcut={['R']} onClick={onRestart}>
          <RotateCw size={16} />
        </Toolbar.Button>
        <Toolbar.Button
          label='Show hotspots'
          shortcut={['H']}
          active={hotspotsShown}
          onClick={onToggleHotspots}
        >
          <MousePointer2 size={16} />
        </Toolbar.Button>
        <Toolbar.Separator />
        <Toolbar.TextButton onClick={onShowInEditor}>
          Show in editor
        </Toolbar.TextButton>
        <Toolbar.Button
          label='Exit prototype'
          shortcut={['Esc']}
          onClick={onExit}
        >
          <X size={16} />
        </Toolbar.Button>
      </Toolbar.Bar>
    </div>
  );
}
