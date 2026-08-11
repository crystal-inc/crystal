import { useCallback } from 'react';
import { Dialog } from '@repo/ui-kit/containers/Dialog';
import { Braces, Maximize2, Minimize2, X } from '@repo/ui-kit/icons';
import { cn } from '@repo/ui-kit/utils/cn';
import { useVariablesSurface } from '../../shared/hooks';
import { MANAGER_MINIMIZED_STYLE, MANAGER_MODAL_STYLE } from '../dimensions';
import { useVariableManagerVisibility } from '../hooks/useVariableManagerVisibility';
import { VariablesToolbarButton } from './VariablesWorkbenchControls';
import { VariablesWorkbench } from './VariablesWorkbench';

export function VariableManager() {
  const { open, minimized, anchor, close } = useVariableManagerVisibility();
  const { setSurface } = useVariablesSurface();

  const handleClose = useCallback(() => {
    setSurface('panel');
    close();
  }, [setSurface, close]);

  return (
    <Dialog
      open={open}
      onClose={handleClose}
      anchor={anchor}
      ariaLabel='Variables manager'
      className={cn('p-0', !minimized && 'flex flex-col')}
      style={minimized ? MANAGER_MINIMIZED_STYLE : MANAGER_MODAL_STYLE}
    >
      {minimized ? (
        <MinimizedHeader onClose={handleClose} />
      ) : (
        <ExpandedContent onClose={handleClose} />
      )}
    </Dialog>
  );
}

function MinimizedHeader({ onClose }: { onClose: () => void }) {
  const { expand } = useVariableManagerVisibility();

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
        Variables
      </span>
      <VariablesToolbarButton title='Expand' onClick={expand}>
        <Maximize2 aria-hidden='true' size={12} />
      </VariablesToolbarButton>
      <VariablesToolbarButton title='Close' onClick={onClose}>
        <X aria-hidden='true' size={12} />
      </VariablesToolbarButton>
    </div>
  );
}

function ExpandedContent({ onClose }: { onClose: () => void }) {
  const { minimize } = useVariableManagerVisibility();

  return (
    <VariablesWorkbench
      variant='dialog'
      toolbarEnd={
        <>
          <VariablesToolbarButton title='Minimize' onClick={minimize}>
            <Minimize2 aria-hidden='true' size={14} />
          </VariablesToolbarButton>
          <VariablesToolbarButton title='Close' onClick={onClose}>
            <X aria-hidden='true' size={14} />
          </VariablesToolbarButton>
        </>
      }
    />
  );
}
