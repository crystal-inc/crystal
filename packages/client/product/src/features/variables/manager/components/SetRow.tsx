import { ChevronDown, GripVertical } from '@repo/ui-kit/icons';
import { useDraftEditor } from '@repo/ui-kit/hooks';
import type { SetStatus } from '@/features/editor/core/variables';

interface SetRowProps {
  name: string;
  selected: boolean;
  isRenaming: boolean;
  /** Called with the trimmed new name when the user commits the rename.
   *  Empty/whitespace commits a no-op (only `onRenameDone` fires). */
  onRename: (next: string) => Promise<boolean>;
  /** Called after a commit or Escape to close the rename UI. */
  onRenameDone: () => void;
  onClick: () => void;
  /** Optional badge text (e.g., search match count). */
  badge?: string;
  /**
   * Per-set status from VariableStore. When undefined, no indicator is shown.
   * Renders a status icon: Check (enabled), horizontal Minus (source),
   * dimmed empty (disabled).
   */
  status?: SetStatus;
  /**
   * Click-to-cycle handler for the status indicator. When omitted the
   * indicator is rendered as a static span instead of a button.
   */
  onStatusChange?: (next: SetStatus) => void;
  /** When true, render a hover-revealed grip icon to hint drag handle. */
  draggable?: boolean;
  /**
   * Nesting depth (0 for root). Adds 5px of left padding per level on top of
   * the base 12px (`px-3`). Used by the folder-tree sidebar layout.
   */
  level?: number;
}

/**
 * User-facing labels for the three set statuses. Designer-friendly terms
 * that describe the behaviour rather than internal state:
 *
 *   Active   — tokens in this set are used on the canvas
 *   Library  — tokens exist as a reference source for OTHER sets but
 *              aren't applied directly (e.g. a primitives palette)
 *   Off      — set is ignored entirely
 */
const STATUS_LABEL: Record<SetStatus, string> = {
  enabled: 'Active',
  source: 'Library',
  disabled: 'Off',
};

const STATUS_TITLE: Record<SetStatus, string> = {
  enabled: 'Active — tokens in this set are used on the canvas',
  source: "Library — tokens are available for other sets to reference, but aren't applied to the canvas directly",
  disabled: 'Off — this set is ignored completely',
};

interface StatusIndicatorProps {
  status: SetStatus;
  onChange?: (next: SetStatus) => void;
}

/**
 * Inline status dropdown — shows the current status label (`Active` /
 * `Reference` / `Inactive`) and opens a native list on click so users can
 * pick any of the three explicitly. Uses a styled `<select>` so keyboard
 * navigation + accessibility come for free.
 *
 * `onChange` is optional; when omitted the label renders as a read-only
 * pill (useful for previews).
 */
function StatusIndicator({ status, onChange }: StatusIndicatorProps) {
  const base =
    'inline-flex items-center gap-1 h-5 px-1.5 rounded-sm text-caption font-medium shrink-0 leading-none';

  const tone =
    status === 'enabled'
      ? 'text-[var(--primary)] bg-transparent'
      : status === 'source'
        ? 'border border-[var(--foreground-muted)] text-[var(--foreground-muted)] bg-transparent'
        : 'border border-[var(--panel-separator)] text-[var(--foreground-muted)] opacity-60 bg-transparent';

  if (!onChange) {
    return (
      <span className={`${base} ${tone}`} title={STATUS_TITLE[status]}>
        {STATUS_LABEL[status]}
      </span>
    );
  }

  return (
    <span
      className={`relative ${base} ${tone} cursor-pointer`}
      title={STATUS_TITLE[status]}
      onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
    >
      <span>{STATUS_LABEL[status]}</span>
      <ChevronDown size={9} strokeWidth={2.5} />
      <select
        value={status}
        onChange={(e) => onChange(e.target.value as SetStatus)}
        onClick={(e) => e.stopPropagation()}
        className="absolute inset-0 w-full h-full opacity-0 cursor-pointer"
        aria-label="Set status"
      >
        <option value="enabled">Active — used on canvas</option>
        <option value="source">Library — reference only</option>
        <option value="disabled">Off — ignored</option>
      </select>
    </span>
  );
}

export function SetRow({
  name,
  selected,
  isRenaming,
  onRename,
  onRenameDone,
  onClick,
  badge,
  status,
  onStatusChange,
  draggable,
  level = 0,
}: SetRowProps) {
  if (isRenaming) {
    return (
      <RenameInput
        name={name}
        onCommit={(next) => {
          if (!next) {
            onRenameDone();
            return;
          }
          void onRename(next).then((ok) => {
            if (ok) onRenameDone();
          });
        }}
      />
    );
  }

  const dimmed = status === 'disabled';
  const paddingClass = level > 0 ? 'pr-3 py-1.5' : 'px-3 py-1.5';
  const leftPadStyle = level > 0 ? { paddingLeft: 12 + 5 * level } : undefined;
  // Nested form controls inside a <button> are invalid HTML — keep the
  // status dropdown as a sibling positioned over the row's right edge.
  return (
    <div className={`group relative flex items-center w-full rounded-md transition-colors ${
      selected
        ? 'bg-[var(--surface-hover)]'
        : dimmed
          ? 'opacity-60 hover:bg-[var(--surface-hover)]'
          : 'hover:bg-[var(--surface-hover)]'
    }`}>
      <button
        type="button"
        style={leftPadStyle}
        className={`flex items-center gap-2 flex-1 min-w-0 ${paddingClass} text-label text-left ${
          selected ? 'text-[var(--foreground)]' : 'text-[var(--foreground-muted)]'
        }`}
        onClick={onClick}
      >
        {draggable && (
          <span
            className="shrink-0 opacity-0 group-hover:opacity-60 text-[var(--foreground-muted)] -ml-1"
            aria-hidden
          >
            <GripVertical size={11} />
          </span>
        )}
        <span className="truncate flex-1">{name}</span>
        {badge && <span className="text-caption text-[var(--foreground-muted)] shrink-0 mr-1">{badge}</span>}
      </button>
      {status && (
        <div className="shrink-0 pr-2">
          <StatusIndicator status={status} onChange={onStatusChange} />
        </div>
      )}
    </div>
  );
}

function RenameInput({
  name,
  onCommit,
}: {
  name: string;
  onCommit: (next: string) => void;
}) {
  const { bindings } = useDraftEditor<string>({
    external: name,
    onCommit: (next) => onCommit(next.trim()),
  });

  return (
    <input
      className="w-full h-7 px-3 py-1.5 text-label rounded-md bg-[var(--panel-input-bg)] text-[var(--foreground)] border-none outline-none"
      autoFocus
      onFocus={(e) => e.currentTarget.select()}
      {...bindings}
    />
  );
}
