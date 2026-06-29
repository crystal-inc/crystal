import type { ComponentType } from 'react';
import { Boxes, Component, File } from 'lucide-react';
import { Glass } from '@repo/ui-kit/containers/Glass';
import { useNavigation } from '@/app/router';
import { useAiMode } from '@/features/editor/core/hooks';
import blueLogo from '@/assets/icons/blue_logo.svg';
import pinkLogo from '@/assets/icons/pink_logo.svg';
import { usePrimaryNav, type LeftView } from './PrimaryNavContext';

/** Total width of the rail glass card, in px. The left panel offsets past it. */
export const RAIL_WIDTH = 56;

const NAV_ITEMS: ReadonlyArray<{
  view: LeftView;
  label: string;
  icon: ComponentType<{ size?: number }>;
}> = [
  { view: 'file', label: 'File', icon: File },
  { view: 'assets', label: 'Assets', icon: Component },
  { view: 'variables', label: 'Variables', icon: Boxes },
];

/**
 * The far-left vertical icon rail (a floating glass card, like the panels). Top:
 * the app logo doubling as back-to-workspaces. Below: three nav items that swap
 * the entire content of the main left panel (File / Assets / Variables) via
 * `usePrimaryNav`. Rendered once by the primary layout; it's `fixed`, so its
 * render position is irrelevant.
 */
export function PrimaryRail() {
  const { navigate } = useNavigation();
  const { aiActive } = useAiMode();
  const { view, setView } = usePrimaryNav();

  return (
    <Glass>
      <aside
        className='fixed flex flex-col items-center z-40 overflow-hidden rounded-2xl'
        style={{ width: RAIL_WIDTH, top: 8, bottom: 8, left: 8 }}
      >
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

        <nav className='flex w-full flex-col items-center gap-1 px-1.5 py-2'>
          {NAV_ITEMS.map(({ view: itemView, label, icon: Icon }) => (
            <RailItem
              key={itemView}
              icon={<Icon size={18} />}
              label={label}
              active={view === itemView}
              onClick={() => setView(itemView)}
            />
          ))}
        </nav>
      </aside>
    </Glass>
  );
}

interface RailItemProps {
  icon: React.ReactNode;
  label: string;
  active: boolean;
  onClick: () => void;
}

function RailItem({ icon, label, active, onClick }: RailItemProps) {
  return (
    <button
      type='button'
      onClick={onClick}
      aria-pressed={active}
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
