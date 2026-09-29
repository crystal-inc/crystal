import { useDraftEditor, type ParseResult } from '@repo/ui-kit/hooks';
import { cn } from '@repo/ui-kit/utils/cn';
import {
  parseLineHeight,
  formatLineHeight,
  type LineHeightValue,
} from '@repo/engine/nodes';
import type { BindingTarget } from '@repo/engine/tokens';
import {
  createTokenTypeForTarget,
  taggedLengthTokenValue,
} from '@/features/editor/core/values/binding';
import { TokenDraftField } from '@/features/editor/ui/values/binding/TokenDraftField';
import type { TextFieldValue } from '../../hooks/useText';
import { MIXED } from '@/features/editor/core/utils/mixed';
import { Properties } from '../../index';

/** Line-height accepts a non-negative number (px), `<n>%` (percent), or the
 *  literal `"auto"`. Parses with a single `useDraftEditor` so transient garbage
 *  (`"1."`, `"1.x"`) doesn't snap the field mid-typing — and so binding detach
 *  fires exactly once on commit instead of per keystroke. When lineHeight is
 *  MIXED, treats it as auto and lets the placeholder carry intent. */
export function LineHeightInput({
  lineHeight,
  onCommit,
  nodeId,
  target,
}: {
  lineHeight: TextFieldValue<LineHeightValue>;
  onCommit: (next: LineHeightValue) => void;
  nodeId?: string;
  target?: BindingTarget;
}) {
  const isMixed = lineHeight === MIXED;
  const externalValue: LineHeightValue = isMixed
    ? { unit: 'auto' }
    : lineHeight;

  const { bindings } = useDraftEditor<LineHeightValue, LineHeightValue>({
    external: externalValue,
    format: (v) => (isMixed ? '' : formatLineHeight(v)),
    parse: (input): ParseResult<LineHeightValue> => {
      const parsed = parseLineHeight(input);
      if (parsed === null) {
        return {
          ok: false,
          error: 'Expected a non-negative number, "<n>%", or "auto"',
        };
      }
      return { ok: true, value: parsed };
    },
    onCommit,
  });
  return (
    <TokenDraftField
      nodeId={nodeId}
      target={target}
      fieldLabel='Line height'
      label={<Properties.Label className='shrink-0'>Line</Properties.Label>}
      currentValue={
        target
          ? taggedLengthTokenValue(createTokenTypeForTarget(target), lineHeight)
          : null
      }
      copyText={isMixed ? null : formatLineHeight(externalValue)}
      renderInput={(inputClassName) => (
        <input
          type='text'
          aria-label='Line height'
          placeholder={isMixed ? 'Mixed' : ''}
          {...bindings}
          className={cn(
            'flex-1 min-w-0 bg-transparent border-none focus:outline-none text-right text-label text-foreground-secondary',
            inputClassName,
          )}
        />
      )}
    />
  );
}
