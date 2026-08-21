import type { ReactNode } from 'react';
import { GripVertical } from '@repo/ui-kit/icons';
import { InlineRenameInput } from './InlineRenameInput';
import { SetRowControlView, type SetRowControl } from './SetRowControl';
import { setRowIndent } from './tokenRowIndent';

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
   * The question this surface asks about the Set — its trailing control. The
   * row owns how it LOOKS; the caller says which value it is in and what a
   * change does (see `SetRowControl`). Omitted, the row carries no control.
   */
  control?: SetRowControl;
  /** When true, render a hover-revealed grip icon to hint drag handle. */
  draggable?: boolean;
  /**
   * Wraps the row's NAME button — where a row-level context menu belongs.
   *
   * It has to go HERE rather than around the whole row: the trailing control
   * carries its own context menu, and a `ContextMenu` rendered inside another
   * one's trigger is treated as a SUBMENU by the floating tree, so it never
   * opens on right-click. Wrapping only the name button keeps the two menus
   * siblings, so each opens over the target the user actually right-clicked.
   */
  menu?: (nameButton: ReactNode) => ReactNode;
  /**
   * Nesting depth (0 for root). Adds 5px of left padding per level on top of
   * the base 12px (`px-3`). Used by the folder-tree sidebar layout.
   */
  level?: number;
}

export function SetRow({
  name,
  selected,
  isRenaming,
  onRename,
  onRenameDone,
  onClick,
  badge,
  control,
  draggable,
  level = 0,
  menu,
}: SetRowProps) {
  if (isRenaming) {
    return (
      <InlineRenameInput
        name={name}
        className='px-3 py-1.5'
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

  // Not participating reads the same whichever question was asked, so the row
  // dims off the control's VALUE rather than off which kind of control it is.
  const dimmed = control?.status === 'disabled';
  const nameButton = (
    <button
      type='button'
      aria-pressed={selected}
      style={{ paddingLeft: setRowIndent(level) }}
      // Its own row, not a menu item: a Set carries a drag handle and a
      // trailing control beside its name, which is not the shape a menu entry
      // has. It takes the LAYER row's scale rather than the menu's — a Set list
      // is a list of things in the document, read the way the layer tree is
      // read, and the folders above it take the same one so the tree has a
      // single voice.
      className={`flex min-w-0 flex-1 cursor-pointer items-center gap-2 py-1.5 pr-3 text-left text-section-label transition-colors ${
        selected ? 'text-foreground' : 'text-app-menu hover:text-foreground'
      }`}
      onClick={onClick}
    >
      {draggable && (
        <span
          className='shrink-0 opacity-0 group-hover:opacity-60 text-[var(--foreground-muted)] -ml-1'
          aria-hidden
        >
          <GripVertical size={11} />
        </span>
      )}
      <span className='truncate flex-1'>{name}</span>
      {badge && (
        <span className='text-caption text-[var(--foreground-muted)] shrink-0 mr-1'>
          {badge}
        </span>
      )}
    </button>
  );
  // Nested form controls inside a <button> are invalid HTML — keep the
  // trailing control as a sibling positioned over the row's right edge.
  return (
    // Both surfaces come from the chrome vocabulary the row already speaks in
    // its scale and its ink — the same pair the Token rows below it hover and
    // select with, so one column answers "under the pointer" and "the one you
    // chose" the same way twice.
    //
    // They used to be a single colour, which is why selection read as nothing:
    // the chosen Set looked exactly like whichever Set the pointer was over,
    // and moving away took the mark with it.
    //
    // Hover is dropped while selected: it is the lighter of the two, so
    // pointing at the selected row would have wiped the very mark it carries.
    // Dimming stays independent of both — a disabled Set reads as disabled
    // whether or not it happens to be the one selected.
    <div
      className={`group relative flex items-center w-full rounded-md transition-colors ${
        selected ? 'bg-app-menu-selected' : 'hover:bg-app-control-hover'
      } ${dimmed ? 'opacity-60' : ''}`}
    >
      {menu ? menu(nameButton) : nameButton}
      {control && (
        <div className='shrink-0 pr-2'>
          <SetRowControlView control={control} setName={name} />
        </div>
      )}
    </div>
  );
}
