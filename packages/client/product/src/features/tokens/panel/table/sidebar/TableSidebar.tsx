import { SetsArea } from './SetsArea';
import { ThemesArea } from './ThemesArea';

interface TableSidebarProps {
  readonly shownThemeId: string | null;
  readonly onShowTheme: (themeId: string) => void;
  readonly onShowSet: () => void;
}

/** The Table's ~130px left column (spec §6): Sets above, Themes below. */
export function TableSidebar({
  shownThemeId,
  onShowTheme,
  onShowSet,
}: TableSidebarProps) {
  return (
    <aside
      aria-label='Sets and themes'
      className='flex w-[130px] shrink-0 flex-col gap-2 overflow-y-auto border-r-[0.5px] border-[var(--panel-separator)] px-1.5 pb-3'
    >
      <SetsArea onShowSet={onShowSet} />
      <ThemesArea shownThemeId={shownThemeId} onShowTheme={onShowTheme} />
    </aside>
  );
}
