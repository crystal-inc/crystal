import { ScrollArea } from '@repo/ui-kit/containers/ScrollArea';
import type { ActiveSetEmptyReason } from '../../shared/hooks';
import { CanvasTokenList } from './CanvasTokenList';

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

/**
 * The active Set's Tokens as a list to apply from: why they cannot be taken
 * when the Set is Reference only, then the chips (or why there are none),
 * scrolling within whatever height the host gives it. The canvas Tokens module
 * and the editor's left column both show the active Set through this.
 */
export function ActiveSetTokens({
  setName,
  tokens,
  applicable,
  emptyReason,
}: {
  readonly setName: string | null;
  readonly tokens: Parameters<typeof CanvasTokenList>[0]['tokens'];
  readonly applicable: boolean;
  readonly emptyReason: ActiveSetEmptyReason | null;
}) {
  return (
    <>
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
    </>
  );
}
