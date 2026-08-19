import { useState } from 'react';
import { Settings2, X } from '@repo/ui-kit/icons';
import { IconButton } from '@repo/ui-kit/buttons/IconButton';
import { FloatingContainer } from '@repo/ui-kit/containers/FloatingContainer';
import { Popover } from '@repo/ui-kit/containers/Popover';
import { ScrollArea } from '@repo/ui-kit/containers/ScrollArea';
import {
  CONTROL_ROW_INSET,
  RIGHT_PANEL_MODULE_RADIUS,
} from '@/shared/app-shell';
import { useEnabledTokens } from '../../shared/hooks';
import { CanvasTokenList } from './CanvasTokenList';
import { CanvasTokenSettings } from './CanvasTokenSettings';

const HEADING_ID = 'canvas-tokens-heading';

interface CanvasTokensModuleProps {
  /** Ceiling the module keeps: a reference to glance at, not the subject. */
  maxHeight: number;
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
 */
export function CanvasTokensModule({
  maxHeight,
  onDismiss,
}: CanvasTokensModuleProps) {
  const tokens = useEnabledTokens();
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsTrigger, setSettingsTrigger] = useState<HTMLDivElement | null>(
    null,
  );

  return (
    // The settings card is anchored to the MODULE, not to the control that
    // opens it: it sits beside this card, and the control happens to live a few
    // pixels inside its trailing edge. Anchoring to the button put the card
    // over the Tokens it is meant to sit next to.
    <div
      ref={setSettingsTrigger}
      className='flex min-h-0 shrink-0 flex-col'
      style={{ maxHeight }}
    >
      <FloatingContainer
        as='section'
        aria-labelledby={HEADING_ID}
        radius={RIGHT_PANEL_MODULE_RADIUS}
        className='pointer-events-auto flex min-h-0 flex-1 flex-col px-1 py-2'
      >
        <div className='flex items-center gap-1 pb-2 pr-1'>
          <div
            id={HEADING_ID}
            role='heading'
            aria-level={2}
            className='min-w-0 flex-1 px-2 text-section-label font-normal leading-[1.3] text-app-label-muted'
          >
            Tokens
          </div>
          {/* What is active decides what this list even contains, so the way to
           *  change it opens FROM here — to the side, leaving the Tokens in
           *  view while the choice is made. */}
          <IconButton
            icon={Settings2}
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

        <ScrollArea className='min-h-0 flex-1'>
          <div className='pb-2'>
            <CanvasTokenList tokens={tokens} />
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
          onClose={() => setSettingsOpen(false)}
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
            <CanvasTokenSettings />
          </FloatingContainer>
        </Popover>
      ) : null}
    </div>
  );
}
