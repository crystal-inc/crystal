import { useState } from 'react';
import { cn } from '@repo/ui-kit/utils/cn';
import { Popover } from '@repo/ui-kit/containers/Popover';
import { Check } from '@repo/ui-kit/icons';
import { MENU_LABEL_CLASS_NAME } from '@repo/ui-kit/overlays';
import { AiProviderLogo } from '@/features/ai-agent/connectors/ui/AiProviderLogo';
import type { McpServerGroup } from '../mcpServerGroups';

const PROVIDER_SLOTS = 4;

export function McpServerProviders({
  name,
  providers,
}: Pick<McpServerGroup, 'name' | 'providers'>) {
  const [anchor, setAnchor] = useState<HTMLButtonElement | null>(null);
  const visible =
    providers.length > PROVIDER_SLOTS
      ? providers.slice(0, PROVIDER_SLOTS - 1)
      : providers;
  const remaining = providers.length - visible.length;
  const enabled = providers.filter((p) => p.ready).length;
  const label = `Providers for ${name}`;
  const count = `${enabled} of ${providers.length} enabled`;
  return (
    <>
      <button
        type='button'
        aria-label={label}
        aria-haspopup='dialog'
        aria-expanded={!!anchor}
        onClick={(e) => setAnchor(anchor ? null : e.currentTarget)}
        className={cn(
          'grid size-full place-content-center place-items-center gap-1 rounded-md text-[var(--dashboard-text-secondary)] hover:bg-[var(--dashboard-hover)] hover:text-[var(--dashboard-text)] focus-visible:outline-2 focus-visible:outline-foreground',
          providers.length > 1 && 'grid-cols-2',
        )}
      >
        {visible.map((p) => (
          <span
            key={p.id}
            title={`${p.label} · ${p.status}`}
            className={p.ready ? undefined : 'opacity-35'}
          >
            <AiProviderLogo provider={p.provider} className='size-4' />
          </span>
        ))}
        {remaining > 0 && (
          <span className='text-[10px] leading-4 font-medium tabular-nums tracking-tight'>
            +{remaining}
          </span>
        )}
      </button>
      {anchor && (
        <Popover
          anchor={anchor}
          aria-label={label}
          placement='bottom-end'
          gap={6}
          className='w-[234px] max-w-[calc(100vw-24px)]'
          onClose={() => setAnchor(null)}
        >
          <p className={MENU_LABEL_CLASS_NAME}>{count}</p>
          <ul
            className='max-h-48 overflow-y-auto overscroll-contain'
            tabIndex={0}
            aria-label={label}
          >
            {providers.map((p) => (
              <li
                key={p.id}
                className='flex min-h-[30px] items-center gap-2 px-2 text-body text-[var(--editor-list-text)]'
              >
                <AiProviderLogo
                  provider={p.provider}
                  className='size-4 shrink-0'
                />
                <span className='flex-1'>{p.label}</span>
                {p.ready ? (
                  <Check size={14} strokeWidth={1.75} aria-label='Enabled' />
                ) : (
                  <span className='text-label text-app-label-muted'>
                    {p.status}
                  </span>
                )}
              </li>
            ))}
          </ul>
        </Popover>
      )}
    </>
  );
}
