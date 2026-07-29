import { AppShell } from '@/shared/app-shell';
import { useNavigation } from '@/navigation/RouterProvider';

interface WorkspaceTitlebarControlsProps {
  position: 'absolute' | 'fixed';
}

export function WorkspaceTitlebarControls({
  position,
}: WorkspaceTitlebarControlsProps) {
  const { back, forward } = useNavigation();

  return (
    <AppShell.TitlebarControls
      back={back}
      forward={forward}
      style={{ position }}
    />
  );
}
