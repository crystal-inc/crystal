import { useRef, useState, type CSSProperties } from 'react';
import { useDraftEditor } from '@repo/ui-kit/hooks';
import { Tooltip } from '@repo/ui-kit/overlays';
import { cn } from '@repo/ui-kit/utils/cn';

interface WorkspaceNameFieldProps {
  name: string;
  onRename: (next: string) => void;
  /** Mount directly into the input when another control starts the rename. */
  initiallyEditing?: boolean;
  onEditingComplete?: () => void;
  /** Classes for the click-to-edit display span. */
  displayClassName?: string;
  /** Classes for the draft `<input>` shown while editing. */
  inputClassName?: string;
  /** Inline style for that input, e.g. the width of the label it replaces. */
  inputStyle?: CSSProperties;
}

/**
 * File name draft that can start from its own display label or mount
 * directly as an input when a surrounding menu initiates the rename.
 */
export function WorkspaceNameField({
  name,
  onRename,
  initiallyEditing = false,
  onEditingComplete,
  displayClassName,
  inputClassName,
  inputStyle,
}: WorkspaceNameFieldProps) {
  const [isEditing, setIsEditing] = useState(initiallyEditing);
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
        style={inputStyle}
        selectOnMount={initiallyEditing}
        onCommit={(next) => {
          if (next && next !== name) onRename(next);
        }}
        onFinish={() => {
          setIsEditing(false);
          onEditingComplete?.();
        }}
      />
    );
  }

  return (
    <Tooltip description='Rename file'>
      <span
        role='button'
        tabIndex={0}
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
    </Tooltip>
  );
}

function WorkspaceNameInput({
  inputRef,
  name,
  className,
  style,
  selectOnMount,
  onCommit,
  onFinish,
}: {
  inputRef: React.RefObject<HTMLInputElement | null>;
  name: string;
  className?: string;
  style?: CSSProperties;
  /** Focus with the whole name selected, for a rename another control started. */
  selectOnMount: boolean;
  onCommit: (next: string) => void;
  onFinish: () => void;
}) {
  const selected = useRef(false);
  const { bindings } = useDraftEditor<string>({
    external: name,
    onCommit: (next) => onCommit(next.trim()),
  });

  return (
    <input
      ref={(element) => {
        inputRef.current = element;
        if (element && selectOnMount && !selected.current) {
          selected.current = true;
          // After the frame: a closing menu hands focus back to its trigger
          // first, which would otherwise blur, and so end, the rename.
          requestAnimationFrame(() => {
            if (!element.isConnected) return;
            element.focus();
            element.select();
          });
        }
      }}
      type='text'
      aria-label='File name'
      {...bindings}
      onBlur={() => {
        bindings.onBlur();
        onFinish();
      }}
      className={className}
      style={style}
    />
  );
}
