import { type ReactNode, type JSX } from 'react';
import { createPortal } from 'react-dom';
import { cn } from '../utils/cn';
import { Glass } from './Glass';

interface DialogProps {
  open: boolean;
  onClose: () => void;
  backdrop?: boolean;
  className?: string;
  children: ReactNode;
}

/** Portal-based dialog with glass morphism styling, Escape-to-close, and click-outside-to-close. */
export function Dialog({ open, onClose, backdrop = false, className, children }: DialogProps): JSX.Element | null {
  if (!open) return null;

  return createPortal(
    <div
      className="fixed inset-0 z-50 flex items-center justify-center"
      onPointerDown={(e) => {
        // Click on overlay (not content) closes
        if (e.target === e.currentTarget) onClose();
      }}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.stopPropagation();
          onClose();
        }
      }}
      tabIndex={-1}
      ref={(el) => el?.focus()}
    >
      {backdrop && <div className="absolute inset-0 bg-black/30 pointer-events-none" />}
      {backdrop ? (
        <div
          className={cn('relative rounded-xl p-4', className)}
          style={{
            background: 'var(--color-surface-elevated)',
            border: '1px solid var(--panel-border)',
            boxShadow: 'var(--panel-shadow)',
            borderRadius: '12px',
          }}
        >
          {children}
        </div>
      ) : (
        <Glass>
          <div className={cn('relative rounded-xl p-4', className)}>
            {children}
          </div>
        </Glass>
      )}
    </div>,
    document.body,
  );
}
