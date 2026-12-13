import { useState } from 'react';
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
 * first letter before that, when it has none, and when it fails to load (offline included).
 */
export function AgentMark({
  agentId,
  displayName,
  iconUrl,
  size,
}: {
  readonly agentId: string;
  readonly displayName: string;
  readonly iconUrl?: string;
  readonly size: 'rail' | 'row';
}) {
  const [logo, setLogo] = useState<LogoState | null>(null);
  const glyph = size === 'rail' ? 'size-5' : 'size-4';

  if (agentId === 'claude' || agentId === 'codex') {
    return (
      <AppMark size={size}>
        <AiProviderLogo provider={agentId} className={glyph} />
      </AppMark>
    );
  }

  // A result belongs to the url it was reported for, so a new icon starts again.
  const status = iconUrl && logo?.url === iconUrl ? logo.status : 'pending';
  return (
    <AppMark size={size}>
      {iconUrl && status !== 'failed' ? (
        <img
          key={iconUrl}
          src={iconUrl}
          alt=''
          loading='eager'
          className={cn(
            glyph,
            'object-contain brightness-0 dark:invert',
            status !== 'loaded' && 'absolute opacity-0',
          )}
          onLoad={() => setLogo({ url: iconUrl, status: 'loaded' })}
          onError={() => setLogo({ url: iconUrl, status: 'failed' })}
        />
      ) : null}
      {status !== 'loaded' ? (
        <span
          aria-hidden='true'
          className={
            size === 'row'
              ? 'text-label leading-4 font-semibold tracking-[-0.01em] text-[var(--dashboard-text-secondary)]'
              : 'text-label leading-4 font-semibold tracking-[-0.01em]'
          }
        >
          {monogramOf(displayName)}
        </span>
      ) : null}
    </AppMark>
  );
}
