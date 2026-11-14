import { useState } from 'react';
import { RENAME_FIELD_CLASS } from './rowStyles';

/**
 * A row's name, edited in place: Enter or leaving the field commits, Escape
 * puts the old name back.
 */
export function RenameField({
  label,
  value,
  onCommit,
  onCancel,
}: {
  readonly label: string;
  readonly value: string;
  onCommit(value: string): void;
  onCancel(): void;
}) {
  const [draft, setDraft] = useState(value);
  const [done, setDone] = useState(false);
  const finish = (commit: boolean) => {
    if (done) return;
    setDone(true);
    const next = draft.trim();
    if (commit && next && next !== value) onCommit(next);
    else onCancel();
  };
  return (
    <input
      aria-label={label}
      autoFocus
      value={draft}
      onFocus={(event) => event.currentTarget.select()}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={() => finish(true)}
      onKeyDown={(event) => {
        event.stopPropagation();
        if (event.key === 'Enter') finish(true);
        if (event.key === 'Escape') finish(false);
      }}
      onClick={(event) => event.stopPropagation()}
      onPointerDown={(event) => event.stopPropagation()}
      className={RENAME_FIELD_CLASS}
    />
  );
}
