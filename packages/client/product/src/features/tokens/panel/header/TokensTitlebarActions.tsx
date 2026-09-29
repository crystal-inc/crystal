import { ToolIconButton } from '@repo/ui-kit/buttons/ToolIconButton';
import { Pin } from '@repo/ui-kit/icons';
import { TokensMoreMenu } from './TokensMoreMenu';

interface TokensTitlebarActionsProps {
  /** Puts the Tokens module on the canvas (and closes the panel). */
  readonly onPinToCanvas: () => void;
}

/** What the shell titlebar shows beside "Tokens": pin to canvas, and `⋯`. */
export function TokensTitlebarActions({
  onPinToCanvas,
}: TokensTitlebarActionsProps) {
  return (
    <div className='flex items-center gap-1'>
      <ToolIconButton
        icon={<Pin aria-hidden='true' strokeWidth={1.5} />}
        aria-label='Pin to canvas'
        title='Pin to canvas'
        onClick={onPinToCanvas}
      />
      <TokensMoreMenu />
    </div>
  );
}
