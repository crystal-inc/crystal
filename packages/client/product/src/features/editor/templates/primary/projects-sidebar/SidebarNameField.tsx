import { useRef } from 'react';
import { useDraftEditor } from '@repo/ui-kit/hooks';
import { cn } from '@repo/ui-kit/utils/cn';

/** A row's name as a draft where the name stands, focused with all of it selected: the rename itself. */
export function SidebarNameField({
  label,
  name,
  onRename,
  onEditingComplete,
  className,
}: {
  label: string;
  name: string;
  onRename: (next: string) => void;
  onEditingComplete: () => void;
  /** Where the row's own text starts, and its weight. */
  className: string;
}) {
  const selected = useRef(false);
  const { bindings } = useDraftEditor<string>({
    external: name,
    onCommit: (draft) => {
      const next = draft.trim();
      if (next && next !== name) onRename(next);
    },
  });

  return (
    <input
      ref={(element) => {
        if (!element || selected.current) return;
        selected.current = true;
        // After the frame: a closing menu hands focus back to its trigger
        // first, which would otherwise blur, and so end, the rename.
        requestAnimationFrame(() => {
          if (!element.isConnected) return;
          element.focus();
          element.select();
        });
      }}
      type='text'
      aria-label={label}
      {...bindings}
      onBlur={() => {
        bindings.onBlur();
        onEditingComplete();
      }}
      className={cn(
        'block h-[30px] w-full min-w-0 rounded-[10px] bg-[var(--app-field-bg)] pr-2 text-[13px] leading-5 text-foreground [box-shadow:var(--app-control-shadow)] focus:outline-none focus-visible:ring-2 focus-visible:ring-foreground/30',
        className,
      )}
    />
  );
}
