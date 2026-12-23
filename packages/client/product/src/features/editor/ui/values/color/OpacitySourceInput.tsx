import { useState } from 'react';
import type { SceneTarget } from '@repo/engine/scene';
import { useTokenResolutionSnapshot } from '@/features/editor/core/tokens/useTokenResolutionSnapshot';
import {
  compositeFieldContract,
  prepareNumericPropertyValue,
} from '@repo/engine/tokens';
import { toPropertySourceTokenSnapshot } from '@repo/workspace';
import { useWorkspaceDoc } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { useDraftFieldValidation } from '@repo/ui-kit/hooks';
import { SourceReferencePicker } from '../SourceReferencePicker';
import { ValueSourceInput } from '../ValueSourceInput';

/**
 * The opacity slot of a `ColorOpacityRow` for an authored source. An absent
 * source follows the color alpha; authoring one overrides it.
 */
export function OpacitySourceInput({
  source,
  sceneTarget,
  opacity,
  onChange,
  onDraftChange,
  label = 'Opacity',
}: {
  readonly source: string | undefined;
  readonly sceneTarget?: SceneTarget;
  readonly opacity: number;
  readonly onChange: (source: string | undefined) => void;
  /** Token forms validate the live draft before permitting submission. */
  readonly onDraftChange?: (source: string | undefined) => void;
  readonly label?: string;
}) {
  const reportValidation = useDraftFieldValidation();
  const doc = useWorkspaceDoc();
  const snapshot = useTokenResolutionSnapshot(sceneTarget);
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

  function validate(text: string): string | null {
    const next = text.trim();
    if (next === '') return null;
    if (!snapshot) return 'The layer is not in the active page';
    if (contract === null) return 'Opacity has no Property source contract';
    const tokenSnapshot = toPropertySourceTokenSnapshot(snapshot);
    const prepared = prepareNumericPropertyValue({
      propertyTarget: contract.property,
      authoredSource: next,
      grammar: 'opacity',
      tokenSnapshot:
        sceneTarget === undefined
          ? {
              ...tokenSnapshot,
              enabledPaths: new Set(tokenSnapshot.values.keys()),
            }
          : tokenSnapshot,
      environment: { baseFontSize: doc.tokenStore.getBaseFontSize() },
    });
    return prepared.ok ? null : prepared.error.message;
  }

  function commit(text: string) {
    const nextError = validate(text);
    reportValidation?.(nextError);
    setError(nextError);
    if (nextError !== null) return;
    onChange(text.trim() || undefined);
    setDraft(null);
  }

  if (contract === null) return null;
  return (
    <div className='flex w-20 shrink-0 items-center gap-0.5'>
      <SourceReferencePicker
        source={draft?.text ?? source ?? ''}
        sceneTarget={sceneTarget}
        grammar='opacity'
        property={contract.property}
        label={label}
        onChange={commit}
        onClearReference={() => {
          reportValidation?.(null);
          setDraft(null);
          setError(null);
          onChange(undefined);
        }}
      >
        <ValueSourceInput
          text={draft?.text ?? display}
          sceneTarget={sceneTarget}
          onTextChange={(text) => {
            if (reportValidation) {
              const nextError = validate(text);
              reportValidation(nextError);
              setError(nextError);
            }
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
            reportValidation?.(null);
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
    </div>
  );
}
