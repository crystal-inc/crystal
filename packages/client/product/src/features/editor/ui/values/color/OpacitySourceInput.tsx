import { useState } from 'react';
import { compositeFieldContract, resolveTokenValue } from '@repo/engine/tokens';
import { InputRow } from '@repo/ui-kit/inputs/InputRow';
import { useWorkspaceDoc } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { SourceReferencePicker } from '../SourceReferencePicker';
import { ValueSourceInput } from '../ValueSourceInput';

/** An absent source follows the color alpha; authoring a source overrides it. */
export function OpacitySourceInput({
  source,
  opacity,
  onChange,
  onDraftChange,
  label = 'Opacity',
}: {
  readonly source: string | undefined;
  readonly opacity: number;
  readonly onChange: (source: string | undefined) => void;
  /** Token forms validate the live draft before permitting submission. */
  readonly onDraftChange?: (source: string | undefined) => void;
  readonly label?: string;
}) {
  const doc = useWorkspaceDoc();
  const contract = compositeFieldContract('effect', 'opacity');
  const [draft, setDraft] = useState<{
    readonly text: string;
    readonly originalSource: string | undefined;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const numeric = source === undefined ? opacity : Number(source);
  const display =
    Number.isFinite(numeric) && source?.trim() !== ''
      ? `${Math.round(numeric * 100)}%`
      : (source ?? `${Math.round(opacity * 100)}%`);

  function commit(text: string) {
    const next = text.trim();
    if (next === '') {
      onChange(undefined);
    } else {
      const resolved = resolveTokenValue(
        { type: 'opacity', source: next },
        'opacity',
        doc.tokenStore.getFlatResolutionContext(),
      );
      if (
        resolved.kind !== 'Resolved' ||
        typeof resolved.value !== 'number' ||
        resolved.value < 0 ||
        resolved.value > 1
      ) {
        setError('Expected opacity from 0% to 100% or an opacity token');
        return;
      }
      onChange(next);
    }
    setError(null);
    setDraft(null);
  }

  if (contract === null) return null;
  return (
    <InputRow className='w-24 shrink-0 !gap-0.5 !px-2'>
      <SourceReferencePicker
        source={draft?.text ?? source ?? ''}
        grammar='opacity'
        property={contract.property}
        label={label}
        onChange={commit}
        onClearReference={() => {
          setDraft(null);
          setError(null);
          onChange(undefined);
        }}
      >
        <ValueSourceInput
          text={draft?.text ?? display}
          onTextChange={(text) => {
            setDraft((previous) => ({
              text,
              originalSource:
                previous === null ? source : previous.originalSource,
            }));
            onDraftChange?.(text.trim() || undefined);
          }}
          onCommit={(text) => {
            if (draft !== null) commit(text);
          }}
          onCancel={() => {
            if (draft !== null) onDraftChange?.(draft.originalSource);
            setDraft(null);
            setError(null);
          }}
          ariaLabel={label}
          aria-invalid={error !== null || undefined}
          tokenType='opacity'
          compatibleTypes={contract.types}
          showResolvedHint={false}
          containerClassName='min-w-0 flex-1'
          className='w-full min-w-0 bg-transparent text-right text-control outline-none'
        />
      </SourceReferencePicker>
    </InputRow>
  );
}
