import { ToolIconButton } from '@repo/ui-kit/buttons/ToolIconButton';
import { Pin } from '@repo/ui-kit/icons';
import { Tooltip } from '@repo/ui-kit/overlays';
import { TokensMoreMenu } from './TokensMoreMenu';

interface TokensPanelActionsProps {
  /** Puts the Tokens module on the canvas (and closes the panel). */
  readonly onPinToCanvas?: () => void;
}

/** At the end of the Tokens panel's top row: pin to canvas, and `⋯`. */
export function TokensPanelActions({ onPinToCanvas }: TokensPanelActionsProps) {
  return (
    <div className='flex items-center gap-1'>
      {onPinToCanvas ? (
        <Tooltip label='Pin to canvas'>
          <ToolIconButton
            className='h-6 w-6 rounded-[6px] text-app-label-muted hover:bg-app-control-hover'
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
