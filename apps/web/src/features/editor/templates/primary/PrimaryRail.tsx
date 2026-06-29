import { useRef, type KeyboardEvent, type ReactNode } from 'react';
import { useNavigation } from '@/app/router';
import { useAiMode } from '@/features/editor/core/hooks';
import blueLogo from '@/assets/icons/blue_logo.svg';
import pinkLogo from '@/assets/icons/pink_logo.svg';
import { usePrimaryNav } from './PrimaryNavContext';
import { LEFT_VIEWS, LEFT_TABPANEL_ID, leftTabId, type LeftView } from './leftViews';
import { PanelCard } from './PanelCard';

/** Total width of the rail, in px. The left panel offsets past it. */
export const RAIL_WIDTH = 72;

/** Gap between the rail and the main panel, in px. Small because the rail's and
 *  panel's white cards add their own `m-1` margins on top. Shared by the panel
 *  offset and the glass tray so they stay consistent. */
export const RAIL_GAP = 2;

/**
 * The far-left vertical icon rail. Top: the app logo doubling as
 * back-to-workspaces. Below: a WAI-ARIA tablist that swaps the entire content of
 * the main left panel (File / Assets / Variables) via `usePrimaryNav`. Rendered
 * once by the primary layout; it's `fixed`, so its render position is irrelevant.
 *
 * The rail is a transparent shell holding a white `PanelCard`; the shared
 * `LeftGlassTray` behind it supplies the glass (one frosted surface spans the
 * rail + main panel).
 */
export function PrimaryRail() {
  const { navigate } = useNavigation();
  const { aiActive } = useAiMode();
  const { view, setView } = usePrimaryNav();

  // Roving-tabindex focus targets — populated by each tab's ref callback so the
  // keyboard handler can move focus to a sibling on arrow / Home / End.
  const tabRefs = useRef<Map<LeftView, HTMLButtonElement>>(new Map());

  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    const keys = LEFT_VIEWS.map((v) => v.key);
    const current = keys.indexOf(view);
    let next = current;

    switch (event.key) {
      case 'ArrowDown':
        next = (current + 1) % keys.length;
        break;
      case 'ArrowUp':
        next = (current - 1 + keys.length) % keys.length;
        break;
      case 'Home':
        next = 0;
        break;
      case 'End':
        next = keys.length - 1;
        break;
      default:
        return;
    }

    event.preventDefault();
    const nextKey = keys[next];
    setView(nextKey); // automatic activation — panels are preloaded components
    tabRefs.current.get(nextKey)?.focus();
  };

  return (
    <aside
      className='fixed flex flex-col items-center z-40 overflow-hidden rounded-2xl'
      style={{ width: RAIL_WIDTH, top: 8, bottom: 8, left: 8 }}
    >
      <PanelCard className='flex flex-1 flex-col items-center self-stretch'>
        <button
          type='button'
          onClick={() => navigate({ screen: 'picker' })}
          aria-label='Back to workspaces'
          className='shrink-0 cursor-pointer rounded-md py-4 transition-opacity hover:opacity-80'
        >
          <img
            src={aiActive ? pinkLogo : blueLogo}
            alt='Back to workspaces'
            width={24}
            className='block h-[27px] w-auto'
          />
        </button>

        <div
          className='w-7 shrink-0'
          style={{ borderTop: '0.5px solid var(--panel-separator)' }}
        />

        <nav
          role='tablist'
          aria-orientation='vertical'
          aria-label='Editor views'
          onKeyDown={onKeyDown}
          className='flex w-full flex-col items-center gap-1 px-1.5 py-2'
        >
          {LEFT_VIEWS.map(({ key, label, Icon }) => (
            <RailItem
              key={key}
              viewKey={key}
              icon={<Icon size={18} />}
              label={label}
              active={view === key}
              onActivate={() => setView(key)}
              registerRef={(el) => {
                if (el) tabRefs.current.set(key, el);
                else tabRefs.current.delete(key);
              }}
            />
          ))}
        </nav>
      </PanelCard>
    </aside>
  );
}

interface RailItemProps {
  viewKey: LeftView;
  icon: ReactNode;
  label: string;
  active: boolean;
  onActivate: () => void;
  registerRef: (el: HTMLButtonElement | null) => void;
}

function RailItem({
  viewKey,
  icon,
  label,
  active,
  onActivate,
  registerRef,
}: RailItemProps) {
  return (
    <button
      ref={registerRef}
      type='button'
      role='tab'
      id={leftTabId(viewKey)}
      aria-controls={LEFT_TABPANEL_ID}
      aria-selected={active}
      tabIndex={active ? 0 : -1}
      onClick={onActivate}
      className={`flex w-full flex-col items-center gap-1 rounded-lg py-2 cursor-pointer transition-colors ${
        active
          ? 'bg-primary/10 text-primary'
          : 'text-foreground-muted hover:text-foreground hover:bg-foreground/5'
      }`}
    >
      {icon}
      <span className='text-[9px] leading-none font-medium'>{label}</span>
    </button>
  );
}
