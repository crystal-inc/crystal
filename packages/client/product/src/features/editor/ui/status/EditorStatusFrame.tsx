import type { ReactNode } from 'react';
import { cn } from '@repo/ui-kit/utils/cn';
import {
  APP_SHELL_BAR_HEIGHT,
  APP_SHELL_FOREGROUND_Z_INDEX,
} from '@/shared/app-shell';
import {
  EDITOR_BACK_BUTTON_LEADING_OFFSET,
  EditorBackButton,
} from './EditorBackButton';

/** Shared editor chrome keeps the dashboard reachable while content is unavailable. */
export function EditorStatusFrame({
  children,
  onBack,
  placement = 'screen',
  className,
}: {
  readonly children: ReactNode;
  readonly onBack: () => void;
  readonly placement?: 'screen' | 'overlay';
  readonly className?: string;
}) {
  const overlay = placement === 'overlay';
  return (
    <div
      className={cn(
        'w-full overflow-hidden',
        overlay
          ? 'absolute inset-0 min-h-0 bg-[var(--background)]/80 backdrop-blur-sm'
          : 'relative min-h-screen bg-bg',
        className,
      )}
      style={overlay ? { zIndex: APP_SHELL_FOREGROUND_Z_INDEX } : undefined}
    >
      <div
        aria-hidden='true'
        className='macos-titlebar-drag-region absolute inset-x-0 top-0'
        data-tauri-drag-region
        style={{ height: APP_SHELL_BAR_HEIGHT }}
      />
      <div
        className='pointer-events-auto absolute left-0 top-0 z-10 flex items-center'
        style={{
          height: APP_SHELL_BAR_HEIGHT,
          marginLeft: EDITOR_BACK_BUTTON_LEADING_OFFSET,
        }}
      >
        <EditorBackButton onClick={onBack} />
      </div>
      {children}
    </div>
  );
}
