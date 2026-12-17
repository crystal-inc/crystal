import { ToolIconButton } from '@repo/ui-kit/buttons/ToolIconButton';
import { Pin } from '@repo/ui-kit/icons';
import { Tooltip } from '@repo/ui-kit/overlays';
import { TokensMoreMenu } from './TokensMoreMenu';

interface TokensTitlebarActionsProps {
  /** Puts the Tokens module on the canvas (and closes the panel). */
  readonly onPinToCanvas?: () => void;
}

/** What the shell titlebar shows beside "Tokens": pin to canvas, and `⋯`. */
export function TokensTitlebarActions({
  onPinToCanvas,
}: TokensTitlebarActionsProps) {
  return (
    <div className='flex items-center gap-1'>
      {onPinToCanvas ? (
        <Tooltip label='Pin to canvas'>
          <ToolIconButton
            className='h-5 w-5 rounded-md text-app-label-muted hover:bg-app-control-hover'
            showIndicator={false}
            icon={<Pin aria-hidden='true' size={14} strokeWidth={1.5} />}
            aria-label='Pin to canvas'
            onClick={onPinToCanvas}
          />
        </Tooltip>
      ) : null}
      <TokensMoreMenu />
    </div>
  );
}
