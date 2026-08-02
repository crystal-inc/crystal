import { FormDialogBody } from './components/Body';
import { FormDialogFooter } from './components/Footer';
import { FormDialogHeader } from './components/Header';
import { FormDialogRoot } from './components/Root';

export const FormDialog = {
  Root: FormDialogRoot,
  Header: FormDialogHeader,
  Body: FormDialogBody,
  Footer: FormDialogFooter,
} as const;
