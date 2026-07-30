import { useAppShellContext } from '../context/AppShellContext';
import { TitlebarControls } from '../controls/TitlebarControls';

export function CollapsedTitlebarControls() {
  const {
    state: { leftCollapsed },
  } = useAppShellContext();

  if (!leftCollapsed) return null;

  return <TitlebarControls style={{ position: 'fixed' }} />;
}
