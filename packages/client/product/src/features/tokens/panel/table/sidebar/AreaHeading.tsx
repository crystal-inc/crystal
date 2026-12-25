import type { ReactNode } from 'react';
import { cn } from '@repo/ui-kit/utils/cn';
import {
  FILE_PANEL_HEADING_CLASS,
  FILE_PANEL_TEXT_CLASS,
} from '@/shared/app-shell/filePanelRows';

/** Names the themes or the sets, with what adds to them (`action`) at its end. */
export function AreaHeading({
  action,
  children,
}: {
  readonly action: ReactNode;
  readonly children: ReactNode;
}) {
  return (
    <div
      className={cn(
        FILE_PANEL_TEXT_CLASS,
        FILE_PANEL_HEADING_CLASS,
        'justify-between pr-1',
      )}
    >
      <h3>{children}</h3>
      {action}
    </div>
  );
}
