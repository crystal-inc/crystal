import { useDraftEditor, type ParseResult } from '@repo/ui-kit/hooks';
import { InputRow } from '@repo/ui-kit/inputs/InputRow';
import {
  parseLetterSpacing,
  formatLetterSpacing,
  type LetterSpacingValue,
  type ValueSource,
} from '@repo/engine/nodes';
import type { BindingTarget } from '@repo/engine/tokens';
import { TokenBindTrigger } from '@/features/editor/ui/values/binding/TokenBindTrigger';
import type { TextFieldValue } from '../../hooks/useText';
import { MIXED } from '@/features/editor/core/utils/mixed';
import { Properties } from '../../index';

/** Letter-spacing accepts a number (px, negative allowed) or `<n>%` (percent,
 *  negative allowed). Empty input commits as `0 px`. MIXED displays empty
 *  string with "Mixed" placeholder. */
export function LetterSpacingInput({
  letterSpacing,
  onCommit,
  nodeId,
  target,
  binding,
}: {
  letterSpacing: TextFieldValue<LetterSpacingValue>;
  onCommit: (next: LetterSpacingValue) => void;
  nodeId?: string;
  target?: BindingTarget;
  binding?: ValueSource;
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
    <InputRow className='group'>
      <Properties.Label className='shrink-0'>Letter</Properties.Label>
      <input
        type='text'
        aria-label='Letter spacing'
        placeholder={isMixed ? 'Mixed' : ''}
        {...bindings}
        className='flex-1 min-w-0 bg-transparent border-none focus:outline-none text-right text-label text-foreground-secondary'
      />
      {nodeId && target && (
        <TokenBindTrigger
          nodeId={nodeId}
          target={target}
          binding={binding}
          ariaLabel="Token binding: Letter spacing"
        />
      )}
    </InputRow>
  );
}
