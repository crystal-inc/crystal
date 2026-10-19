import {
  Eye,
  Globe,
  InsertPage,
  PickElement,
  Search,
  type IconComponent,
} from '@repo/ui-kit/icons';
import { cn } from '@repo/ui-kit/utils/cn';
import { TOP_BAR_TEXT_BUTTON_CLASS_NAME } from '@/features/editor/templates/primary/topBarStyles';

interface Feature {
  readonly title: string;
  readonly description: string;
  readonly icon: IconComponent;
  readonly upcoming?: boolean;
}

const FEATURES: readonly Feature[] = [
  {
    title: 'Insert page',
    description: 'Turn the whole page into editable layers on your canvas.',
    icon: InsertPage,
  },
  {
    title: 'Select element',
    description: 'Pick any element, then insert it or copy it. ⇧⌘C',
    icon: PickElement,
  },
  {
    title: 'AI sees what you browse',
    description:
      'Coming next: the open page and your selection go to the agent.',
    icon: Eye,
    upcoming: true,
  },
];

/** What an empty browser tab offers; the address bar stays the primary action. */
export function BrowserStartScreen({
  onFocusAddress,
}: {
  onFocusAddress: () => void;
}) {
  return (
    <div className='flex h-full flex-col items-center justify-center gap-5 overflow-y-auto p-6 text-center'>
      <span className='flex size-12 shrink-0 items-center justify-center rounded-full bg-[var(--panel-input-bg)] text-foreground-secondary'>
        <Globe size={22} aria-hidden='true' />
      </span>
      <div className='flex max-w-[280px] flex-col gap-1'>
        <h2 className='text-title font-medium text-foreground'>
          Search or enter a URL
        </h2>
        <p className='text-label text-foreground-secondary'>
          Pages open here, beside your canvas.
        </p>
      </div>
      <button
        type='button'
        onClick={onFocusAddress}
        className={TOP_BAR_TEXT_BUTTON_CLASS_NAME}
      >
        <Search size={14} aria-hidden='true' className='mr-1.5' />
        Focus address bar
      </button>
      <ul className='flex w-full max-w-[320px] flex-col gap-2'>
        {FEATURES.map(({ title, description, icon: Icon, upcoming }) => (
          <li
            key={title}
            aria-disabled={upcoming ? 'true' : undefined}
            className={cn(
              'flex items-start gap-3 rounded-xl bg-[var(--panel-input-bg)] p-3 text-left',
              upcoming && 'opacity-60',
            )}
          >
            <span className='mt-0.5 shrink-0 text-foreground-secondary'>
              <Icon size={16} aria-hidden='true' />
            </span>
            <span className='flex min-w-0 flex-col gap-0.5'>
              <span className='text-label font-medium text-foreground'>
                {title}
              </span>
              <span className='text-caption text-foreground-secondary'>
                {description}
              </span>
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}
