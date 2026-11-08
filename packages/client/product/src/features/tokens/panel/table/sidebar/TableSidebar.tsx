import { SetsArea } from './SetsArea';
import { ThemesArea } from './ThemesArea';

interface TableSidebarProps {
  readonly registerFlush?: (flush: () => Promise<boolean>) => () => void;
  readonly beforeEdit?: () => Promise<boolean>;
  readonly onCreateTheme?: (groupId?: string) => void;
  readonly shownThemeId: string | null;
  readonly onShowTheme: (themeId: string) => void;
  readonly onShowSet: (setId: string) => void;
}

/** The management overview lists theme configurations and token storage. */
export function TableSidebar({
  registerFlush,
  beforeEdit,
  onCreateTheme,
  shownThemeId,
  onShowTheme,
  onShowSet,
}: TableSidebarProps) {
  return (
    <aside
      aria-label='Sets and themes'
      className='flex flex-col gap-3 px-[18px] pb-3'
    >
      <ThemesArea
        shownThemeId={shownThemeId}
        onShowTheme={onShowTheme}
        registerFlush={registerFlush}
        beforeEdit={beforeEdit}
        onCreateTheme={onCreateTheme}
      />
      <SetsArea
        onShowSet={onShowSet}
        registerFlush={registerFlush}
        beforeEdit={beforeEdit}
      />
    </aside>
  );
}
