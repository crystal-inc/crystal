import { useDraftEditor, type ParseResult } from '@repo/ui-kit/hooks';
import { parseLetterSpacing, formatLetterSpacing, type LetterSpacingValue } from '@repo/engine/nodes';
import type { TextFieldValue } from '../../hooks/useText';
import { MIXED } from '@/features/editor/core/utils/mixed';

/** Letter-spacing accepts a number (px, negative allowed) or `<n>%` (percent,
 *  negative allowed). Empty input commits as `0 px`. MIXED displays empty
 *  string with "Mixed" placeholder. */
export function LetterSpacingInput({
  letterSpacing,
  onCommit,
}: {
  letterSpacing: TextFieldValue<LetterSpacingValue>;
  onCommit: (next: LetterSpacingValue) => void;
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
    <div
      className="h-7 rounded-md px-2 flex items-center gap-1 text-[11px] text-foreground-secondary"
      style={{ background: 'var(--panel-input-bg)', border: '0.5px solid rgba(0,0,0,0.03)' }}
    >
      <span className="text-foreground-muted shrink-0">Letter</span>
      <input
        type="text"
        placeholder={isMixed ? 'Mixed' : ''}
        {...bindings}
        className="flex-1 min-w-0 bg-transparent border-none focus:outline-none text-right"
      />
    </div>
  );
}
