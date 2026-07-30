import { AppShell } from '@/shared/app-shell';

interface WorkspaceTitlebarControlsProps {
  position: 'absolute' | 'fixed';
}

export function WorkspaceTitlebarControls({
  position,
}: WorkspaceTitlebarControlsProps) {
  return <AppShell.TitlebarControls style={{ position }} />;
}
