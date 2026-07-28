import { AppShell } from '@/shared/app-shell';
import { useNavigation } from '@/navigation/RouterProvider';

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
 * History goes through `useNavigation()` — the host owns the history stack
 * (browser vs. Tauri webview), product code never touches `window.history`.
 */
export function TitlebarControls({
  position,
  'data-testid': testId,
}: TitlebarControlsProps) {
  const { back, forward } = useNavigation();

  return (
    <AppShell.TitlebarControls
      back={back}
      forward={forward}
      data-testid={testId}
      style={{ position }}
    />
  );
}
