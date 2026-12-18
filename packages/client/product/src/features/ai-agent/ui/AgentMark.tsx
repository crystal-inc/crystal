import { useState, type ReactElement } from 'react';
import { cn } from '@repo/ui-kit/utils/cn';
import { AppMark } from '@/shared/components/AppMark';
import { AiProviderLogo } from '../connectors/ui/AiProviderLogo';

type LogoState = { readonly url: string; readonly status: 'loaded' | 'failed' };

/** The first letter or digit of the name, upper-cased for the reader's locale; `?` if none. */
function monogramOf(displayName: string): string {
  const first = displayName.match(/[\p{L}\p{N}]/u)?.[0];
  return first ? first.toLocaleUpperCase() : '?';
}

/**
 * An agent's mark, the same everywhere it appears (picker rail, settings row). Claude and Codex
 * keep their built-in marks; any other agent shows its registry icon once it has loaded and its
 * fallback (by default its initial) while loading, when absent or on failure.
 */
export function AgentMark({
  agentId,
  displayName,
  iconUrl,
  fallback,
}: {
  readonly agentId: string;
  readonly displayName: string;
  readonly iconUrl?: string;
  readonly fallback?: ReactElement;
}) {
  const [logo, setLogo] = useState<LogoState | null>(null);

  if (agentId === 'claude' || agentId === 'codex') {
    return (
      <AppMark>
        <AiProviderLogo provider={agentId} />
      </AppMark>
    );
  }

  // A result belongs to the url it was reported for, so a new icon starts again.
  const status = iconUrl && logo?.url === iconUrl ? logo.status : 'pending';
  return (
    <AppMark>
      {iconUrl && status !== 'failed' ? (
        <img
          key={iconUrl}
          src={iconUrl}
          alt=''
          loading='eager'
          className={cn(
            'object-contain brightness-0 dark:invert',
            status !== 'loaded' && 'absolute opacity-0',
          )}
          onLoad={() => setLogo({ url: iconUrl, status: 'loaded' })}
          onError={() => setLogo({ url: iconUrl, status: 'failed' })}
        />
      ) : null}
      {status !== 'loaded' &&
        (fallback ?? (
          <span className='text-label leading-4 font-semibold tracking-[-0.01em]'>
            {monogramOf(displayName)}
          </span>
        ))}
    </AppMark>
  );
}
