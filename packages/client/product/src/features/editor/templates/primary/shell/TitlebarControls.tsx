import { AppShell } from '@/shared/app-shell';

interface TitlebarControlsProps {
  /** `absolute` when the cluster rides inside the expanded left panel;
   *  `fixed` when the panel is collapsed and it floats over the shell. */
  position: 'absolute' | 'fixed';
  'data-testid'?: string;
}

/**
 * The sidebar-toggle + back/forward cluster on the desktop titlebar band.
 * Rendered from BOTH shell states (inside the expanded left panel, and floating
 * once it collapses), so it lives here rather than being copied into each.
 *
 * History actions are injected by the owning app-shell composition, so the host
 * continues to own the history stack (browser vs. Tauri webview).
 */
export function TitlebarControls({
  position,
  'data-testid': testId,
}: TitlebarControlsProps) {
  return (
    <AppShell.TitlebarControls data-testid={testId} style={{ position }} />
  );
}
