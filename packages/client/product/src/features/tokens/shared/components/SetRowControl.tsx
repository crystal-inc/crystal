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
    'border border-[var(--foreground-muted)] text-[var(--foreground-muted)] bg-transparent',
  disabled:
    'border border-[var(--panel-separator)] text-[var(--foreground-muted)] opacity-60 bg-transparent',
};

interface SetRowControlViewProps {
  readonly control: SetRowControl;
  /**
   * The row's Set name. A membership checkbox is named after the Set it is
   * about — every row would otherwise announce the same thing, and the name is
   * the only part of a checkbox that says WHICH one it is.
   */
  readonly setName: string;
}

/**
 * Renders one `SetRowControl`. A normal click toggles the two states a user
 * reaches for; the deliberate Reference-only state lives in the control's
 * context menu, for both questions, so the gesture is learned once.
 */
export function SetRowControlView({
  control,
  setName,
}: SetRowControlViewProps) {
  const { kind, status, onChange } = control;
  const toggled = status === 'enabled' ? 'disabled' : 'enabled';

  // Only the NAMING differs between the two questions: a status pill announces
  // the answer it is showing, a membership checkbox announces the Set and lets
  // `aria-checked` carry the answer.
  const naming =
    kind === 'status'
      ? { 'aria-label': `Set status: ${LABEL.status[status]}` }
      : {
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
