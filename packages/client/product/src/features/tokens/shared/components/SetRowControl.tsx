import { ContextMenu } from '@repo/ui-kit/overlays';
import type { TokenSetStatus } from '@repo/engine/tokens';
import type { TokenSetRowAppearance } from './tokenSetRowStyles';

/**
 * The trailing control on a Set row: the Set's status in the document.
 *
 * The caller supplies only the meaning, which value the control is in, and
 * what a change to it does. The markup, the sizing, the tone and the
 * interaction live here, so every list of Sets draws the same control.
 *
 * The status is one click away in all three of its values: the pill opens a
 * menu listing Enabled, Reference only and Disabled. A surface that needs
 * another per-row control adds a variant to this union rather than copying
 * the control.
 */
export type SetRowControl = {
  readonly kind: 'status';
  /** The Set's effective status in the document. */
  readonly status: TokenSetStatus;
  readonly onChange: (next: TokenSetStatus) => void;
};

const PILL_BASE =
  'inline-flex items-center gap-1 h-5 px-1.5 rounded text-caption font-medium shrink-0 leading-none cursor-pointer';

const PILL_TONE: Record<TokenSetStatus, string> = {
  enabled: 'text-[var(--primary)] bg-transparent',
  'reference-only':
    'border border-[var(--foreground-muted)] text-app-label-muted bg-transparent',
  disabled:
    'border border-[var(--panel-separator)] text-app-label-muted opacity-60 bg-transparent',
};

/** The one spelling of each status a person reads in a menu. */
export const SET_STATUS_LABEL: Record<TokenSetStatus, string> = {
  enabled: 'Enabled',
  'reference-only': 'Reference only',
  disabled: 'Disabled',
};

/** What the 20px pill shows: the menu and the accessible name say the rest. */
const SHORT_LABEL: Record<TokenSetStatus, string> = {
  enabled: 'On',
  'reference-only': 'Ref',
  disabled: 'Off',
};

const STATUS_ORDER: readonly TokenSetStatus[] = [
  'enabled',
  'reference-only',
  'disabled',
];

/**
 * The Set's status in the document: one click opens all three (spec §6: no
 * status may be right-click only). Named after the SET as well as its status,
 * so a list of Sets is a list of distinguishable controls.
 */
function SetStatusMenu({
  appearance,
  status,
  onChange,
  setName,
}: {
  readonly appearance: TokenSetRowAppearance;
  readonly status: TokenSetStatus;
  readonly onChange: (next: TokenSetStatus) => void;
  readonly setName: string;
}) {
  return (
    // Keeps the row's drag and its own context menu out of this control.
    <div
      className='flex items-center'
      onContextMenu={(event) => event.stopPropagation()}
      onPointerDown={(event) => event.stopPropagation()}
    >
      <ContextMenu>
        <ContextMenu.ButtonTrigger
          label={`Status of ${setName}: ${SET_STATUS_LABEL[status]}`}
          className={
            appearance === 'panel'
              ? `inline-flex h-[30px] shrink-0 cursor-pointer items-center justify-center rounded-[8px] px-2 text-label transition-colors hover:text-[var(--editor-list-emphasis)] ${status === 'enabled' ? 'text-[var(--editor-list-text)]' : 'text-app-label-muted'}`
              : `${PILL_BASE} ${PILL_TONE[status]}`
          }
        >
          {SHORT_LABEL[status]}
        </ContextMenu.ButtonTrigger>
        <ContextMenu.Content>
          {STATUS_ORDER.map((option) => (
            <ContextMenu.Item
              key={option}
              disabled={option === status}
              onSelect={() => onChange(option)}
            >
              {SET_STATUS_LABEL[option]}
            </ContextMenu.Item>
          ))}
        </ContextMenu.Content>
      </ContextMenu>
    </div>
  );
}

interface SetRowControlViewProps {
  readonly appearance?: TokenSetRowAppearance;
  readonly control: SetRowControl;
  /**
   * The row's Set name. The control is named after the Set it is about: every
   * row would otherwise announce the same thing, and the name is the only part
   * of the control that says WHICH one it is.
   */
  readonly setName: string;
}

/** Renders one `SetRowControl`: the status menu (`SetStatusMenu`). */
export function SetRowControlView({
  appearance = 'default',
  control,
  setName,
}: SetRowControlViewProps) {
  return (
    <SetStatusMenu
      appearance={appearance}
      status={control.status}
      onChange={control.onChange}
      setName={setName}
    />
  );
}
