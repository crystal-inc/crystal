import { ContextMenu } from '@repo/ui-kit/overlays';
import type { TokenSetStatus } from '@repo/engine/tokens';

/**
 * The trailing control on a Set row — the QUESTION a surface asks about the Set.
 *
 * Two surfaces ask two different questions of the same Set. The Tokens panel
 * asks how the Set participates in the document; the Token Theme form asks how
 * THIS Token Theme includes it. The answers land in different places — a manual
 * status on the `TokenStore`, a `TokenThemeSetConfig` on the Token Theme — so
 * the CALLBACK is the caller's, but the control is not.
 *
 * The caller therefore supplies only the meaning: which value the control is
 * in, and what a change to it does. The markup, the sizing, the tone and the
 * interaction live here, because that is the only way two lists of Sets cannot
 * drift apart — the previous arrangement had the Token Theme form drawing its
 * own rows, and they had already diverged in typography, spacing and hover.
 *
 * A third surface asking a third question is a third VARIANT here, not a third
 * copy of the control.
 *
 * The document status is one click away in all three of its values: the pill
 * opens a menu listing Enabled, Reference only and Disabled. The `membership`
 * arm belongs to the Token Theme form that is being removed, and goes with it.
 */
export type SetRowControl =
  | {
      readonly kind: 'status';
      /** The Set's effective status in the document. */
      readonly status: TokenSetStatus;
      readonly onChange: (next: TokenSetStatus) => void;
    }
  | {
      readonly kind: 'membership';
      /**
       * How one Token Theme includes the Set. Three-valued rather than a
       * boolean, because that is what a Token Theme PERSISTS per Set
       * (`TokenThemeSetConfig.status`) and what the active Token Theme's union
       * resolves a Set's status from — a boolean here would quietly delete a
       * Token Theme's ability to mark a Set reference-only.
       */
      readonly status: TokenSetStatus;
      readonly onChange: (next: TokenSetStatus) => void;
    };

/**
 * The words each question uses for the same three values. The vocabulary is one
 * — the store spells all of these `enabled | reference-only | disabled` — but
 * "Enabled" is an answer about the document and "Included" is an answer about a
 * Token Theme, and a row that said "Enabled" inside a Token Theme form would be
 * asking the user to hold both meanings at once.
 */
const LABEL: Record<SetRowControl['kind'], Record<TokenSetStatus, string>> = {
  status: {
    enabled: 'Enabled',
    'reference-only': 'Reference only',
    disabled: 'Disabled',
  },
  membership: {
    enabled: 'Included',
    'reference-only': 'Reference only',
    disabled: 'Not included',
  },
};

const TITLE: Record<SetRowControl['kind'], Record<TokenSetStatus, string>> = {
  status: {
    enabled: 'Enabled — tokens in this set are used on the canvas',
    'reference-only':
      "Reference only — tokens are available for other sets to reference, but aren't applied to the canvas directly",
    disabled: 'Disabled — this set is ignored completely',
  },
  membership: {
    enabled: 'Included — this Theme turns the Set on',
    'reference-only':
      "Reference only — this Theme offers the Set's tokens to other sets, but doesn't apply them",
    disabled: 'Not included — this Theme leaves the Set off',
  },
};

/** `reference-only` is neither in nor out, which is what `mixed` is for. */
const MEMBERSHIP_CHECKED: Record<TokenSetStatus, boolean | 'mixed'> = {
  enabled: true,
  'reference-only': 'mixed',
  disabled: false,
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
export const SET_STATUS_LABEL: Record<TokenSetStatus, string> = LABEL.status;

/** What the 20px pill shows — the menu and the accessible name say the rest. */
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
 * The Set's status in the document: one click opens all three (spec §6 — no
 * status may be right-click only). Named after the SET as well as its status,
 * so a list of Sets is a list of distinguishable controls.
 */
function SetStatusMenu({
  status,
  onChange,
  setName,
}: {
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
          className={`${PILL_BASE} ${PILL_TONE[status]}`}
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
  readonly control: SetRowControl;
  /**
   * The row's Set name. Both controls are named after the Set they are about
   * — every row would otherwise announce the same thing, and the name is the
   * only part of the control that says WHICH one it is.
   */
  readonly setName: string;
}

/**
 * Renders one `SetRowControl`. The document status opens all three statuses on
 * a click (`SetStatusMenu`). The membership checkbox still toggles Included /
 * Not included on a click and keeps Reference only in its context menu, until
 * the Token Theme form it serves is removed.
 */
export function SetRowControlView({
  control,
  setName,
}: SetRowControlViewProps) {
  if (control.kind === 'status') {
    return (
      <SetStatusMenu
        status={control.status}
        onChange={control.onChange}
        setName={setName}
      />
    );
  }

  const { kind, status, onChange } = control;
  const toggled = status === 'enabled' ? 'disabled' : 'enabled';

  // A membership checkbox announces the Set and lets `aria-checked` carry the
  // answer.
  const naming = {
    role: 'checkbox',
    'aria-checked': MEMBERSHIP_CHECKED[status],
    'aria-label': `${setName} in this Theme`,
  };

  return (
    // The row's own context menu must stay reachable: a `ContextMenu` nested
    // inside another one's trigger is read as a SUBMENU and never opens, so the
    // right-click is stopped here rather than allowed to bubble into the row's.
    <div onContextMenu={(event) => event.stopPropagation()}>
      <ContextMenu>
        {/* Flex, so the row's own `items-center` still reaches the control.
         *  A block trigger would lay the control out as a LINE OF TEXT, and the
         *  row sets no type size of its own — the strut would come from the
         *  inherited 16px/24px body text and sit the control below the name it
         *  is supposed to line up with. The row's name button is a flex item
         *  for the same reason (see `TokenSetRowMenu`), so both children of a
         *  Set row are placed by the one rule the row states. */}
        <ContextMenu.Trigger className='flex items-center'>
          <button
            type='button'
            className={`${PILL_BASE} ${PILL_TONE[status]}`}
            title={TITLE[kind][status]}
            {...naming}
            onPointerDown={(event) => event.stopPropagation()}
            onClick={(event) => {
              event.stopPropagation();
              onChange(toggled);
            }}
          >
            {LABEL[kind][status]}
          </button>
        </ContextMenu.Trigger>
        <ContextMenu.Content>
          <ContextMenu.Item
            disabled={status === 'reference-only'}
            onSelect={() => onChange('reference-only')}
          >
            Reference only
          </ContextMenu.Item>
        </ContextMenu.Content>
      </ContextMenu>
    </div>
  );
}
