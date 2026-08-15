import { type ReactNode } from 'react';
import { Braces } from '@repo/ui-kit/icons';
import { asPureReference, type BindingTarget } from '@repo/engine/variables';
import type { ValueSource } from '@repo/engine/nodes';
import { useVariablePicker } from '@/features/editor/core/values/hooks';
import { VariableBindingPill } from './VariableBindingPill';
import { VariablePicker } from '@/features/variables/picker/components/VariablePicker';

interface VariableBindTriggerProps {
  nodeId: string;
  target: BindingTarget;
  binding: ValueSource | undefined;
  ariaLabel: string;
  /** Content to show when not bound (e.g. the raw value display). Replaced by pill when bound. */
  fallback?: ReactNode;
}

/**
 * Inline variable bind trigger.
 * - When bound: shows the `{variable.path}` pill (red when unresolved)
 * - When unbound: shows fallback content + small {x} icon on hover
 */
export function VariableBindTrigger({
  nodeId,
  target,
  binding,
  ariaLabel,
  fallback,
}: VariableBindTriggerProps) {
  const { anchorRect, openPicker, closePicker, bind, setSource, detach } =
    useVariablePicker(nodeId, target);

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
          <VariableBindingPill path={boundPath} className='max-w-[80px]' />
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
            title='Bind variable'
          >
            <Braces size={10} className='text-[var(--foreground-muted)]' />
          </button>
        </>
      )}

      {anchorRect && (
        <VariablePicker
          target={target}
          sceneTarget={{ kind: 'node', nodeId }}
          anchorRect={anchorRect}
          currentBinding={boundPath ?? undefined}
          currentSource={binding?.source}
          onBind={bind}
          onSourceCommit={setSource}
          onDetach={detach}
          onClose={closePicker}
        />
      )}
    </>
  );
}
