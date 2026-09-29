import { useState } from 'react';
import { ArrowLeft, Bookshelf, X } from '@repo/ui-kit/icons';
import { IconButton } from '@repo/ui-kit/buttons/IconButton';
import { FloatingContainer } from '@repo/ui-kit/containers/FloatingContainer';
import { Popover } from '@repo/ui-kit/containers/Popover';
import { ScrollArea } from '@repo/ui-kit/containers/ScrollArea';
import { cn } from '@repo/ui-kit/utils/cn';
import {
  DismissHoldContext,
  useDismissHoldOwner,
} from '@/shared/overlays/dismissHold';
import {
  CONTROL_ROW_INSET,
  RIGHT_PANEL_MODULE_RADIUS,
} from '@/shared/app-shell';
import { useTokensPanelView } from '@/features/editor/core/tokens';
import {
  useActiveSetApplicableTokens,
  type ActiveSetEmptyReason,
} from '../../shared/hooks';
import { CanvasTokenList } from './CanvasTokenList';
import { CanvasTokenSettings } from './CanvasTokenSettings';

const HEADING_ID = 'canvas-tokens-heading';

/** How the Set is referred to in prose when there is a name to use. */
function nameOf(setName: string | null): string {
  return setName === null ? 'This Set' : `“${setName}”`;
}

/**
 * Why the Tokens below are readable but inert.
 *
 * It accompanies the list rather than replacing it. Muting the chips says THAT
 * they cannot be taken; only this says why, and a control that looks unavailable
 * without saying why is the same unexplained silence as one that looks available
 * and does nothing.
 *
 * "Reference only" is the phrase the Set's own status control uses, so the reader is
 * being told the same thing twice in the same language rather than being taught
 * a second vocabulary for it.
 */
function referenceNoteFor(setName: string | null): string {
  return `${nameOf(setName)} is Reference only — its Tokens can be read here, not applied.`;
}

/**
 * What an empty list means, said plainly, in the vocabulary the Set's own
 * status control already teaches ("Reference only", "Disabled").
 *
 * The two states the Tokens panel also has an opinion about take the panel's
 * exact words, so the surfaces cannot describe one document two ways. The other
 * two are states the panel never reaches, because the panel lists a Set's
 * Tokens whatever its status while this surface may only offer what a layer can
 * take — so they are stated here for the first time rather than borrowed.
 *
 * The Set is named wherever there is a name to use: the settings card that
 * chose it is usually closed again by the time this is read, and "this Set"
 * with no Set on screen is the sentence that makes a working module look broken.
 */
function emptyLineFor(
  reason: ActiveSetEmptyReason,
  setName: string | null,
): string {
  switch (reason) {
    // The panel's own words, verbatim.
    case 'no-sets':
      return 'No Token Sets yet';
    case 'set-empty':
      return 'No Tokens in this Set';
    case 'disabled':
      return `${nameOf(setName)} is disabled — its Tokens are ignored completely`;
    case 'shadowed':
      return `Every Token in ${nameOf(setName)} is overridden by a Set below it`;
  }
}

interface CanvasTokensModuleProps {
  /** Ceiling the module grows to before it scrolls instead. */
  maxHeight: number;
  /** Floor it yields to when the column is tight, before Layers gives anything up. */
  minHeight: number;
  /**
   * The reader dragged this module to a height of their own.
   *
   * It changes what the card does with space it is not filling. Left to size
   * itself, the card draws its content and no more, so a two-swatch list is a
   * two-swatch card rather than one two thirds empty. A height somebody CHOSE
   * is a different fact: the reader asked for that much card, and drawing less
   * of it would leave the rule they dragged floating below a card that stopped
   * short of it — the gesture visibly not taking.
   */
  pinned?: boolean;
  /**
   * The reader wants the whole surface instead of the stand-in.
   *
   * A callback rather than a reach for the work-space context: this module
   * lives under `features/tokens/` and that context is the editor template's,
   * so the template that PLACES the module is the thing that knows how to open
   * its panel. It is also the shape already here — `onDismiss` is the same
   * arrangement read from the other end.
   */
  onOpenPanel: () => void;
  /** The reader does not want it here. Its own control, so it has a way out. */
  onDismiss: () => void;
}

/**
 * The Tokens module beside the canvas: what can be applied, and nothing else.
 *
 * It reads the Token store itself rather than being handed a list, so the
 * sidebar that places it does not have to — the sidebar is mounted for every
 * editor session and this module for the sessions that ask for it, and a hook
 * cannot be called conditionally. Mounting can.
 *
 * What it shows is the ACTIVE Set's applicable Tokens, so the Set chosen in the
 * settings card beside it is the Set on offer here. It used to merge every
 * participating Set into one list, which made choosing a Set a click that
 * changed nothing a reader could see — the settings card marked a row and the
 * Tokens under it stayed exactly as they were.
 *
 * Apply-only still describes what may be APPLIED here, not what may be read. A
 * Reference Set's Tokens are listed — they are what the enabled Sets are built
 * out of, and looking one up is a thing a designer does — but they are listed
 * INERT, with no path from a press to a write (see `TokenRow`'s `applicable`),
 * and the card says why above them. A disabled Set is a different matter: it is
 * ignored completely, so there is nothing to read there either and the card
 * says only that.
 *
 * Where there is genuinely nothing to show, the card names WHICH nothing rather
 * than going blank — see `emptyLineFor`.
 */
export function CanvasTokensModule({
  maxHeight,
  minHeight,
  pinned = false,
  onOpenPanel,
  onDismiss,
}: CanvasTokensModuleProps) {
  const { setName, tokens, applicable, emptyReason } =
    useActiveSetApplicableTokens();
  const [settingsOpen, setSettingsOpen] = useState(false);
  const { requestThemes } = useTokensPanelView();
  const settingsDismissHold = useDismissHoldOwner();
  const [settingsTrigger, setSettingsTrigger] = useState<HTMLDivElement | null>(
    null,
  );

  return (
    // The settings card is anchored to the MODULE, not to the control that
    // opens it: it sits beside this card, and the control happens to live a few
    // pixels inside its trailing edge. Anchoring to the button put the card
    // over the Tokens it is meant to sit next to.
    // This box is the module's CLAIM on the column, and the card inside it is
    // what the reader sees. Keeping them separate is what lets the floor mean
    // "stop shrinking here" without also meaning "be at least this tall": the
    // box holds the floor, the card sizes to its own content, and where the
    // content is shorter the leftover is empty rather than padded — invisible,
    // because this is the last module in the column. `min-height` alone cannot
    // say that; it is a floor on the size, so a two-swatch list would render as
    // a card two thirds empty.
    //
    // The high shrink factor is the column's priority rule made mechanical:
    // when the modules together ask for more than the column has, nearly all
    // the shortfall is taken from here until the floor stops it, and only what
    // is left over reaches Layers. Ordering the give-way any other way would
    // need the column to measure its children, which is exactly what it does
    // not do.
    //
    // The floor is dropped entirely when there is nothing to show, so an empty
    // Tokens module cannot hold back space Layers wants for a card with one
    // heading in it.
    <div
      ref={setSettingsTrigger}
      className='flex min-h-0 flex-col'
      style={{
        maxHeight,
        minHeight: tokens.length > 0 ? minHeight : undefined,
        flexShrink: 100,
      }}
    >
      <FloatingContainer
        as='section'
        aria-labelledby={HEADING_ID}
        radius={RIGHT_PANEL_MODULE_RADIUS}
        // Sized by its content and free to shrink — NOT `flex-1`. Filling the
        // box would undo the split above and pad a short list back out to the
        // floor.
        //
        // Unless the reader chose the height, in which case filling it is the
        // whole point: the box IS what they asked for, and a card stopping
        // short of the rule they just dragged reads as the drag not taking.
        className={cn(
          'pointer-events-auto flex min-h-0 flex-col px-1 py-2',
          pinned && 'flex-1',
        )}
      >
        <div className='flex items-center gap-1 pb-2 pr-1'>
          <div
            id={HEADING_ID}
            role='heading'
            aria-level={2}
            className='min-w-0 px-2 text-section-label font-normal leading-[1.3] text-app-label-muted'
          >
            Tokens
          </div>
          {/* Beside the NAME, and apart from the two at the far edge — because
           *  it is not the same kind of control. Those two act on this card
           *  where it stands: one configures what it lists, the other puts it
           *  away. This one hands the reader over to the full surface, and a
           *  control that leaves sitting between two that stay would break the
           *  pair and read as a third way of adjusting the card.
           *
           *  It is the return half of the panel's "Pin to canvas". The panel
           *  opens to the LEFT of the canvas, so left is where this points,
           *  and standing at the name rather than the trailing edge is what
           *  keeps it pointing across the shortest way there rather than back
           *  over its own card. */}
          <IconButton
            icon={ArrowLeft}
            size={12}
            variant='compact'
            ariaLabel='Open the Tokens panel'
            title='Open the Tokens panel'
            onClick={onOpenPanel}
          />

          {/* The controls that act on this card sit at the trailing edge, so
           *  the free space between is what separates leaving from staying. */}
          <div className='flex-1' />

          {/* What is active decides what this list even contains, so the way to
           *  change it opens FROM here — to the side, leaving the Tokens in
           *  view while the choice is made.
           *
           *  A shelf of ordered compartments rather than a gear: what this
           *  opens is the Token Sets in cascade order and the Theme choosing
           *  between them, which is the token system's own structure. A gear is
           *  the product's word for preferences, and it was being read as
           *  application settings by people looking for exactly this. The
           *  accessible name is unchanged and is what actually names the
           *  control — the glyph only has to stop misdirecting. */}
          <IconButton
            icon={Bookshelf}
            size={12}
            variant='compact'
            active={settingsOpen}
            ariaLabel='Themes and Token Sets'
            title='Themes and Token Sets'
            onClick={() => setSettingsOpen((open) => !open)}
          />
          {/* Appearing on its own means it needs a way out that does not involve
           *  opening the panel it is standing in for. */}
          <IconButton
            icon={X}
            size={12}
            variant='compact'
            ariaLabel='Hide Tokens from the canvas'
            title='Hide Tokens from the canvas'
            onClick={onDismiss}
          />
        </div>

        {/* Why the chips below cannot be taken, standing where they cannot be
         *  missed: ABOVE the scroll and outside it, so it is read before the
         *  first chip is reached and does not scroll away from the Tokens it is
         *  about. A muted caption rather than a warning — nothing is wrong
         *  here, the Set is doing exactly what Reference means. */}
        {!applicable && tokens.length > 0 && (
          <p className='px-2 pb-2 text-caption text-[var(--foreground-muted)]'>
            {referenceNoteFor(setName)}
          </p>
        )}

        <ScrollArea className='min-h-0 flex-1'>
          <div className='pb-2'>
            <CanvasTokenList
              tokens={tokens}
              applicable={applicable}
              emptyLine={
                emptyReason === null ? null : emptyLineFor(emptyReason, setName)
              }
            />
          </div>
        </ScrollArea>
      </FloatingContainer>

      {settingsOpen && settingsTrigger ? (
        /* `surface='bare'` is the documented way to keep the overlay's
         *  positioning and dismissal while the CHILD owns the look — so this
         *  reads as the same white card as its neighbours, and closing it is a
         *  click anywhere else. Neutralising the glass through `surfaceStyle`
         *  would have left a frosted layer under a solid one. */
        <Popover
          anchor={settingsTrigger}
          onClose={settingsDismissHold.guard(() => setSettingsOpen(false))}
          placement='right-start'
          // The same distance the modules keep from each other in the column,
          // so the card reads as one more of them rather than a thing pinned on.
          gap={CONTROL_ROW_INSET}
          surface='bare'
        >
          <FloatingContainer
            as='section'
            aria-label='Themes and Token Sets'
            radius={RIGHT_PANEL_MODULE_RADIUS}
            className='w-[280px] py-1'
          >
            {/* A Set row's delete confirmation is portalled outside this
             *  card, so answering it is an outside press; it holds the card
             *  open until it has been answered. */}
            <DismissHoldContext value={settingsDismissHold.hold}>
              <CanvasTokenSettings
                onEditThemes={() => {
                  // Themes are edited in the panel's Table: ask for its Themes
                  // area, then open the panel it lives in.
                  setSettingsOpen(false);
                  requestThemes();
                  onOpenPanel();
                }}
              />
            </DismissHoldContext>
          </FloatingContainer>
        </Popover>
      ) : null}
    </div>
  );
}
