import { AlertCircle, AlertTriangle, Info } from '../icons';

export type NoticeSeverity = 'info' | 'warning' | 'error';

/** Shared visual and announcement language for inline and floating feedback. */
export const noticePresentation = {
  info: {
    icon: Info,
    accent: 'text-[var(--foreground-subtle)]',
    role: 'status',
  },
  warning: {
    icon: AlertTriangle,
    accent: 'text-[var(--warning)]',
    role: 'status',
  },
  error: { icon: AlertCircle, accent: 'text-[var(--danger)]', role: 'alert' },
} as const;

export const noticeActionClassName =
  'cursor-pointer rounded-md px-2 py-1 text-label font-medium text-[var(--foreground)] underline underline-offset-2 hover:bg-[var(--panel-input-bg)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--foreground)] disabled:cursor-not-allowed disabled:opacity-50';
