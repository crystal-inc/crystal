import { type ReactNode } from 'react';
import { Braces } from '@repo/ui-kit/icons';
import { asPureReference, type BindingTarget } from '@repo/engine/tokens';
import type { ValueSource } from '@repo/engine/nodes';
import { useTokenPicker } from '@/features/editor/core/values/hooks';
import { TokenBindingPill } from './TokenBindingPill';
import { TokenPicker } from '@/features/tokens/picker/components/TokenPicker';

interface TokenBindTriggerProps {
  nodeId: string;
  target: BindingTarget;
  binding: ValueSource | undefined;
  ariaLabel: string;
  /** Content to show when not bound (e.g. the raw value display). Replaced by pill when bound. */
  fallback?: ReactNode;
}

/**
 * Inline token bind trigger.
 * - When bound: shows the `{token.path}` pill (red when unresolved)
 * - When unbound: shows fallback content + small {x} icon on hover
 */
export function TokenBindTrigger({
  nodeId,
  target,
  binding,
  ariaLabel,
  fallback,
}: TokenBindTriggerProps) {
  const { anchorRect, openPicker, closePicker, bind, setSource, detach } =
    useTokenPicker(nodeId, target);

  const boundPath = binding ? asPureReference(binding.source) : null;

  return (
    <>
      {boundPath !== null ? (
        <button
          type='button'
          aria-label={ariaLabel}
          value={boundPath}
          onClick={openPicker}
          className='flex-1 flex items-center gap-1 min-w-0 overflow-hidden'
        >
          <TokenBindingPill path={boundPath} className='max-w-[80px]' />
          {fallback && <span className='opacity-50 truncate'>{fallback}</span>}
        </button>
      ) : (
        <>
          {fallback}
          <button
            type='button'
            aria-label={ariaLabel}
            value='unbound'
            onClick={openPicker}
            className='p-0.5 rounded opacity-0 group-hover:opacity-60 hover:!opacity-100 transition-opacity'
            title='Bind token'
          >
            <Braces size={10} className='text-[var(--foreground-muted)]' />
          </button>
        </>
      )}

      {anchorRect && (
        <TokenPicker
          accepts={{ kind: 'binding', target }}
          sceneTarget={{ kind: 'node', nodeId }}
          anchorRect={anchorRect}
          currentPath={boundPath}
          currentSource={binding?.source}
          onPick={(token) => void bind(token)}
          onSourceCommit={setSource}
          onDetach={detach}
          onClose={closePicker}
        />
      )}
    </>
  );
}
