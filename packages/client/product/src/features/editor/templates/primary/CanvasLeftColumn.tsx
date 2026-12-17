import { CONTROL_ROW_INSET, WORK_SURFACE_GUTTER } from '@/shared/app-shell';
import { usePrimaryNav } from './PrimaryNavContext';
import { COLUMN_BOTTOM_INSET, SidebarHomeView } from './SidebarHomeView';
import { SIDEBAR_VIEWS } from './sidebarViews';

/**
 * The column floating over the canvas's left edge: the layers (File) by
 * default, or the view a top-bar chip chose, as one card in the same place.
 */
export function CanvasLeftColumn() {
  const { view } = usePrimaryNav();
  if (view === 'file') return <SidebarHomeView />;
  const View = (SIDEBAR_VIEWS.find((v) => v.key === view) ?? SIDEBAR_VIEWS[0])
    .View;
  return (
    <div
      className='pointer-events-none absolute z-40 flex flex-col'
      style={{
        left: WORK_SURFACE_GUTTER,
        top: CONTROL_ROW_INSET,
        bottom: COLUMN_BOTTOM_INSET,
      }}
    >
      <section
        aria-label={SIDEBAR_VIEWS.find((v) => v.key === view)?.label}
        className='pointer-events-auto flex max-h-full min-h-0 w-80 flex-col overflow-hidden rounded-[10px] bg-app-surface shadow-sm'
      >
        <View />
      </section>
    </div>
  );
}
