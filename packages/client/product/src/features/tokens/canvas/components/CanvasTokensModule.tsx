import { X } from '@repo/ui-kit/icons';
import { IconButton } from '@repo/ui-kit/buttons/IconButton';
import { FloatingContainer } from '@repo/ui-kit/containers/FloatingContainer';
import { ScrollArea } from '@repo/ui-kit/containers/ScrollArea';
import { RIGHT_PANEL_MODULE_RADIUS } from '@/shared/app-shell';
import { useEnabledTokens } from '../../shared/hooks';
import { CanvasTokenList } from './CanvasTokenList';

const HEADING_ID = 'canvas-tokens-heading';

interface CanvasTokensModuleProps {
  /** Floor the module keeps, so it stays a place to pick from. */
  minHeight: number;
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
  minHeight,
  onDismiss,
}: CanvasTokensModuleProps) {
  const tokens = useEnabledTokens();

  return (
    <FloatingContainer
      as='section'
      aria-labelledby={HEADING_ID}
      radius={RIGHT_PANEL_MODULE_RADIUS}
      className='pointer-events-auto flex min-h-0 shrink-0 flex-col px-1 py-2'
      style={{ minHeight }}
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
        {/* Appearing on its own means it needs a way out that does not involve
         *  opening the panel it is standing in for. */}
        <IconButton
          icon={X}
          size={12}
          variant='compact'
          aria-label='Hide Tokens from the canvas'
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
  );
}
