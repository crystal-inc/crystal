import { SetsArea } from './SetsArea';
import { ThemesArea } from './ThemesArea';

interface TableSidebarProps {
  readonly shownThemeId: string | null;
  readonly onShowTheme: (themeId: string) => void;
  readonly onShowSet: (setId: string) => void;
}

/** The management overview lists theme configurations and token storage. */
export function TableSidebar({
  shownThemeId,
  onShowTheme,
  onShowSet,
}: TableSidebarProps) {
  return (
    <aside
      aria-label='Sets and themes'
      className='flex flex-col gap-3 px-3 pb-3'
    >
      <ThemesArea shownThemeId={shownThemeId} onShowTheme={onShowTheme} />
      <SetsArea onShowSet={onShowSet} />
    </aside>
  );
}
