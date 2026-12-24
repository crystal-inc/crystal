import { useRef } from 'react';
import { useDraftEditor } from '@repo/ui-kit/hooks';

/** The file's name as a draft, focused with the whole name selected: the rename itself. */
export function WorkspaceNameField({
  name,
  onRename,
  onEditingComplete,
  className,
}: {
  name: string;
  onRename: (next: string) => void;
  onEditingComplete: () => void;
  className?: string;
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
      aria-label='File name'
      {...bindings}
      onBlur={() => {
        bindings.onBlur();
        onEditingComplete();
      }}
      className={className}
    />
  );
}
