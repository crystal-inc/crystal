import { useState, type ReactNode } from 'react';
import {
  WorkSpaceContext,
  useWorkSpaceValue,
} from '@/features/editor/templates/primary/WorkSpaceContext';

export function WorkSpaceHarness({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const value = useWorkSpaceValue({
    open,
    toggle: () => setOpen((current) => !current),
    availableModels: [],
  });
  return <WorkSpaceContext value={value}>{children}</WorkSpaceContext>;
}
