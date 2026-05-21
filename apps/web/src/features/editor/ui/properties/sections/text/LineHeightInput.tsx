import { useDraftEditor, type ParseResult } from '@repo/ui-kit/hooks';
import { parseLineHeight, formatLineHeight, type LineHeightValue } from '@repo/engine/nodes';
import type { TextFieldValue } from '../../hooks/useText';
import { MIXED } from '@/features/editor/core/utils/mixed';

/** Line-height accepts a non-negative number (px), `<n>%` (percent), or the
 *  literal `"auto"`. Parses with a single `useDraftEditor` so transient garbage
 *  (`"1."`, `"1.x"`) doesn't snap the field mid-typing — and so binding detach
 *  fires exactly once on commit instead of per keystroke. When lineHeight is
 *  MIXED, treats it as auto and lets the placeholder carry intent. */
export function LineHeightInput({
  lineHeight,
  onCommit,
}: {
  lineHeight: TextFieldValue<LineHeightValue>;
  onCommit: (next: LineHeightValue) => void;
}) {
  const isMixed = lineHeight === MIXED;
  const externalValue: LineHeightValue = isMixed ? { unit: 'auto' } : lineHeight;

  const { bindings } = useDraftEditor<LineHeightValue, LineHeightValue>({
    external: externalValue,
    format: (v) => (isMixed ? '' : formatLineHeight(v)),
    parse: (input): ParseResult<LineHeightValue> => {
      const parsed = parseLineHeight(input);
      if (parsed === null) {
        return { ok: false, error: 'Expected a non-negative number, "<n>%", or "auto"' };
      }
      return { ok: true, value: parsed };
    },
    onCommit,
  });
  return (
    <input
      type="text"
      placeholder={isMixed ? 'Mixed' : 'Line height'}
      {...bindings}
      className="flex-1 min-w-0 text-[11px] text-foreground-secondary bg-transparent border-none focus:outline-none"
    />
  );
}
