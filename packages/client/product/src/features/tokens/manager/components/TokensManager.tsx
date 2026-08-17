import { Dialog } from '@repo/ui-kit/containers/Dialog';
import { Braces, Maximize2, Minimize2, X } from '@repo/ui-kit/icons';
import { cn } from '@repo/ui-kit/utils/cn';
import { MANAGER_MINIMIZED_STYLE, MANAGER_MODAL_STYLE } from '../dimensions';
import { useTokensManagerVisibility } from '../hooks/useTokensManagerVisibility';
import { TokensToolbarButton } from './TokensWorkbenchControls';
import { TokensWorkbench } from './TokensWorkbench';

/**
 * The floating host of the advanced Token manager (spec §10.5): a draggable
 * modal reached only by EXPANDING the basic panel.
 *
 * Passing `anchor` is what makes `Dialog` draggable, and dragging is bounded by
 * the same component's `useDragBounds` — so the modal can never be pushed
 * substantially off-screen. This host therefore owns placement and chrome
 * (minimize / close) and nothing else; the surface inside it is the workbench,
 * unchanged and hosted exactly one way.
 */
export function TokensManager() {
  const { open, minimized, anchor, close } = useTokensManagerVisibility();

  return (
    <Dialog
      open={open}
      onClose={close}
      anchor={anchor}
      ariaLabel='Tokens manager'
      className={cn('p-0', !minimized && 'flex flex-col')}
      style={minimized ? MANAGER_MINIMIZED_STYLE : MANAGER_MODAL_STYLE}
    >
      {minimized ? (
        <MinimizedHeader onClose={close} />
      ) : (
        <ExpandedContent onClose={close} />
      )}
    </Dialog>
  );
}

function MinimizedHeader({ onClose }: { onClose: () => void }) {
  const { expand } = useTokensManagerVisibility();

  return (
    <div
      data-dialog-header
      className='flex cursor-grab items-center gap-2 px-3 py-2 active:cursor-grabbing'
    >
      <Braces
        aria-hidden='true'
        size={14}
        className='shrink-0 text-[var(--foreground-muted)]'
      />
      <span className='flex-1 text-label font-medium text-[var(--foreground)]'>
        Tokens
      </span>
      <TokensToolbarButton title='Expand' onClick={expand}>
        <Maximize2 aria-hidden='true' size={12} />
      </TokensToolbarButton>
      <TokensToolbarButton title='Close' onClick={onClose}>
        <X aria-hidden='true' size={12} />
      </TokensToolbarButton>
    </div>
  );
}

function ExpandedContent({ onClose }: { onClose: () => void }) {
  const { minimize } = useTokensManagerVisibility();

  return (
    <TokensWorkbench
      toolbarEnd={
        <>
          <TokensToolbarButton title='Minimize' onClick={minimize}>
            <Minimize2 aria-hidden='true' size={14} />
          </TokensToolbarButton>
          <TokensToolbarButton title='Close' onClick={onClose}>
            <X aria-hidden='true' size={14} />
          </TokensToolbarButton>
        </>
      }
    />
  );
}
