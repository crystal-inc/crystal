import { useRef, useState } from 'react';
import { useDraftEditor } from '@repo/ui-kit/hooks';
import { cn } from '@repo/ui-kit/utils/cn';

interface WorkspaceNameFieldProps {
  name: string;
  onRename: (next: string) => void;
  /** Classes for the click-to-edit display span. */
  displayClassName?: string;
  /** Classes for the draft `<input>` shown while editing. */
  inputClassName?: string;
}

/**
 * Click-to-edit workspace name: a span that swaps to a draft input committing on
 * Enter / blur. Shared by the floating pill (collapsed shell) and the left-panel
 * header (expanded shell) so the rename mechanism lives in ONE place — the two
 * surfaces only differ in styling, passed via `displayClassName` / `inputClassName`.
 */
export function WorkspaceNameField({
  name,
  onRename,
  displayClassName,
  inputClassName,
}: WorkspaceNameFieldProps) {
  const [isEditing, setIsEditing] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const startEdit = () => {
    setIsEditing(true);
    requestAnimationFrame(() => inputRef.current?.select());
  };

  if (isEditing) {
    return (
      <WorkspaceNameInput
        inputRef={inputRef}
        name={name}
        className={inputClassName}
        onCommit={(next) => {
          if (next && next !== name) onRename(next);
        }}
        onFinish={() => setIsEditing(false)}
      />
    );
  }

  return (
    <span
      role='button'
      tabIndex={0}
      title='Rename workspace'
      onClick={startEdit}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          startEdit();
        }
      }}
      className={cn('cursor-text', displayClassName)}
    >
      {name}
    </span>
  );
}

function WorkspaceNameInput({
  inputRef,
  name,
  className,
  onCommit,
  onFinish,
}: {
  inputRef: React.RefObject<HTMLInputElement | null>;
  name: string;
  className?: string;
  onCommit: (next: string) => void;
  onFinish: () => void;
}) {
  const { bindings } = useDraftEditor<string>({
    external: name,
    onCommit: (next) => onCommit(next.trim()),
  });

  return (
    <input
      ref={inputRef}
      type='text'
      aria-label='Workspace name'
      {...bindings}
      onBlur={() => {
        bindings.onBlur();
        onFinish();
      }}
      className={className}
    />
  );
}
