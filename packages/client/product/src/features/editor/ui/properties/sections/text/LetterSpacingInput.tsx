import { useDraftEditor, type ParseResult } from '@repo/ui-kit/hooks';
import { cn } from '@repo/ui-kit/utils/cn';
import {
  parseLetterSpacing,
  formatLetterSpacing,
  type LetterSpacingValue,
} from '@repo/engine/nodes';
import type { BindingTarget } from '@repo/engine/tokens';
import {
  createTokenTypeForTarget,
  taggedLengthTokenValue,
} from '@/features/editor/core/values/binding';
import { TokenDraftField } from '@/features/editor/ui/values/binding/TokenDraftField';
import type { TextFieldValue } from '../../hooks/useText';
import { MIXED } from '@/features/editor/core/utils/mixed';
import { FIELD_LABEL_CLASS } from './fieldLabel';

/** Letter-spacing accepts a number (px, negative allowed) or `<n>%` (percent,
 *  negative allowed). Empty input commits as `0 px`. MIXED displays empty
 *  string with "Mixed" placeholder. */
export function LetterSpacingInput({
  letterSpacing,
  onCommit,
  nodeId,
  target,
}: {
  letterSpacing: TextFieldValue<LetterSpacingValue>;
  onCommit: (next: LetterSpacingValue) => void;
  nodeId?: string;
  target?: BindingTarget;
}) {
  const isMixed = letterSpacing === MIXED;
  const externalValue: LetterSpacingValue = isMixed
    ? { unit: 'px', value: 0 }
    : letterSpacing;

  const { bindings } = useDraftEditor<LetterSpacingValue, LetterSpacingValue>({
    external: externalValue,
    format: (v) => (isMixed ? '' : formatLetterSpacing(v)),
    parse: (input): ParseResult<LetterSpacingValue> => {
      const parsed = parseLetterSpacing(input);
      if (parsed === null) {
        return { ok: false, error: 'Expected a number or "<n>%"' };
      }
      return { ok: true, value: parsed };
    },
    onCommit,
  });

  return (
    <TokenDraftField
      nodeId={nodeId}
      target={target}
      fieldLabel='Letter spacing'
      label={<span className={FIELD_LABEL_CLASS}>Letter</span>}
      currentValue={
        target
          ? taggedLengthTokenValue(
              createTokenTypeForTarget(target),
              letterSpacing,
            )
          : null
      }
      copyText={isMixed ? null : formatLetterSpacing(externalValue)}
      renderInput={(inputClassName) => (
        <input
          type='text'
          aria-label='Letter spacing'
          placeholder={isMixed ? 'Mixed' : ''}
          {...bindings}
          className={cn(
            'flex-1 min-w-0 bg-transparent border-none focus:outline-none text-right text-control text-foreground-secondary',
            inputClassName,
          )}
        />
      )}
    />
  );
}
