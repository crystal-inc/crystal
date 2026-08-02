import type { FormEventHandler, ReactNode } from 'react';
import { Dialog } from '@repo/ui-kit/containers/Dialog';

interface FormDialogRootProps {
  ariaLabel: string;
  children: ReactNode;
  closeOnOutsideClick: boolean;
  onClose(): void;
  onSubmit: FormEventHandler<HTMLFormElement>;
}

export function FormDialogRoot({
  ariaLabel,
  children,
  closeOnOutsideClick,
  onClose,
  onSubmit,
}: FormDialogRootProps) {
  return (
    <Dialog
      open
      onClose={onClose}
      ariaLabel={ariaLabel}
      closeOnOutsideClick={closeOnOutsideClick}
      glass={false}
      className='w-[440px] max-w-[calc(100vw-2rem)] p-0'
    >
      <form onSubmit={onSubmit}>{children}</form>
    </Dialog>
  );
}
