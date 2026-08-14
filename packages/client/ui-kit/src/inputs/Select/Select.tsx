// Floating UI's `setReference` / `setFloating` are stable CALLBACK refs (not a
// `.current` read during render), but the React Compiler's `react-hooks/refs`
// heuristic mis-flags them — the same documented exception `Dialog` /
// `ContextMenu` carry. Disable it for this file.
/* eslint-disable react-hooks/refs */
import { useRef, useState, type JSX } from 'react';
import { Check, ChevronDown } from '../../icons';
import { cn } from '../../utils/cn';
import {
  useFloating,
  useInteractions,
  useClick,
  useDismiss,
  useRole,
  useListNavigation,
  useTypeahead,
  autoUpdate,
  offset,
  flip,
  shift,
  size,
  OVERLAY_VIEWPORT_PADDING,
  FloatingPortal,
  FloatingFocusManager,
} from '../../overlays';
import { type SelectNode, flattenSelect, findSelectPath } from './types';

interface SelectProps {
  value: string;
  onChange: (value: string) => void;
  /** Flat options, or nested `{ label, options }` groups for a tree. */
  options: SelectNode[];
  className?: string;
  /** Inline z-index for the portaled menu when nested inside another overlay. */
  menuZIndex?: number;
  /** Shown on the trigger when no option matches `value`. */
  placeholder?: string;
  'aria-label'?: string;
}

const INDENT_BASE = 8;
const INDENT_STEP = 12;

/**
 * Custom dropdown select — a drop-in replacement for a native `<select>` that
 * additionally supports arbitrarily nested groups. Positioned by the shared
 * overlay subsystem (offset/flip/shift/size), so it always stays on screen and
 * scrolls inside if taller than the viewport. Keyboard: open on click/Enter,
 * arrow-key navigation, type-to-jump (typeahead), Enter/click to pick, Escape /
 * outside-click to close. Width is inherited from `className` / the parent, like
 * the native control it replaces.
 */
export function Select({
  value,
  onChange,
  options,
  className,
  menuZIndex,
  placeholder = '',
  'aria-label': ariaLabel,
}: SelectProps): JSX.Element {
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState<number | null>(null);

  const { items, leafValues, leafLabels } = flattenSelect(options);
  const selectedLabel = findSelectPath(options, value);
  // `-1` (the controlled value isn't among the options) → null, so list-nav
  // seeds no initial selection instead of indexing `listRef[-1]`.
  const selectedIndex = leafValues.indexOf(value);

  const { refs, floatingStyles, context } = useFloating({
    open,
    onOpenChange: setOpen,
    placement: 'bottom-start',
    whileElementsMounted: autoUpdate,
    middleware: [
      offset(4),
      flip({ padding: OVERLAY_VIEWPORT_PADDING }),
      shift({ padding: OVERLAY_VIEWPORT_PADDING }),
      size({
        padding: OVERLAY_VIEWPORT_PADDING,
        apply({ rects, availableHeight, elements }) {
          // Keep the menu as compact as its control and cap it to the viewport.
          elements.floating.style.width = `${rects.reference.width}px`;
          elements.floating.style.maxHeight = `${Math.max(0, availableHeight)}px`;
        },
      }),
    ],
  });

  const listRef = useRef<Array<HTMLElement | null>>([]);
  // Leaf labels in nav order, for type-to-jump. A ref (not the array) keeps the
  // typeahead interaction stable while the labels track re-renders.
  const labelsRef = useRef<Array<string | null>>(leafLabels);
  labelsRef.current = leafLabels;

  const { getReferenceProps, getFloatingProps, getItemProps } = useInteractions([
    useClick(context),
    useDismiss(context),
    useRole(context, { role: 'listbox' }),
    useListNavigation(context, {
      listRef,
      activeIndex,
      selectedIndex: selectedIndex < 0 ? null : selectedIndex,
      onNavigate: setActiveIndex,
      loop: true,
      // Always highlight the current value on open, however the list was
      // opened. The default ('auto') only does this for keyboard opens, so a
      // mouse open left the highlight unset and the first arrow key was spent
      // moving onto the FIRST option instead of past the selected one — a
      // native <select> never behaves that way.
      focusItemOnOpen: true,
    }),
    useTypeahead(context, {
      listRef: labelsRef,
      activeIndex,
      // Open list → move the highlight; closed → pick the match directly, the
      // way a native <select> selects on type.
      onMatch: open
        ? setActiveIndex
        : (index) => {
            const next = leafValues[index];
            if (next !== undefined) {
              onChange(next);
              setOpen(false);
            }
          },
    }),
  ]);

  const choose = (next: string) => {
    onChange(next);
    setOpen(false);
  };

  return (
    <>
      <button
        ref={refs.setReference}
        type='button'
        value={value}
        role="combobox"
        aria-label={ariaLabel}
        aria-haspopup="listbox"
        aria-expanded={open}
        {...getReferenceProps()}
        className={cn(
          'relative flex items-center h-7 rounded-md pl-2 pr-6 text-left text-label text-foreground-secondary cursor-pointer',
          'focus:outline-none focus:ring-1 focus:ring-primary transition-colors',
          className,
        )}
        style={{ background: 'var(--panel-input-bg)' }}
      >
        <span className="truncate">{selectedLabel ?? placeholder}</span>
        <ChevronDown
          size={10}
          className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 text-foreground-muted"
        />
      </button>

      {open && (
        <FloatingPortal>
          <FloatingFocusManager context={context} modal={false}>
            <div
              ref={refs.setFloating}
              {...getFloatingProps()}
              style={{
                ...floatingStyles,
                background: 'var(--panel-bg)',
                border: '0.5px solid var(--panel-border)',
                boxShadow: 'var(--panel-shadow)',
                zIndex: menuZIndex,
              }}
              className="z-50 rounded-md p-1 outline-none"
            >
              {items.map((item) => {
                if (item.kind === 'group') {
                  return (
                    <div
                      key={item.key}
                      style={{ paddingLeft: INDENT_BASE + item.depth * INDENT_STEP }}
                      className="pr-3 py-1 text-caption font-semibold uppercase tracking-wide text-[var(--foreground-muted)] select-none"
                    >
                      {item.label}
                    </div>
                  );
                }
                const selected = item.value === value;
                const active = activeIndex === item.navIndex;
                return (
                  <button
                    key={item.key}
                    type="button"
                    role="option"
                    aria-selected={selected}
                    ref={(node) => {
                      listRef.current[item.navIndex] = node;
                    }}
                    tabIndex={active ? 0 : -1}
                    {...getItemProps({ onClick: () => choose(item.value) })}
                    style={{ paddingLeft: INDENT_BASE + item.depth * INDENT_STEP }}
                    className={cn(
                      'flex h-7 w-full items-center gap-1.5 rounded-[5px] pr-2 text-left text-label outline-none transition-colors',
                      selected
                        ? 'bg-[var(--panel-bg)] text-foreground ring-1 ring-inset ring-[var(--panel-border)]'
                        : active
                          ? 'bg-[var(--panel-bg)] text-foreground ring-1 ring-inset ring-[var(--panel-border)]'
                          : 'text-foreground-secondary hover:bg-[var(--panel-bg)] hover:text-foreground hover:ring-1 hover:ring-inset hover:ring-[var(--panel-border)]',
                    )}
                  >
                    <span className="w-3 shrink-0 flex items-center justify-center">
                      {selected && <Check size={12} />}
                    </span>
                    <span className="truncate">{item.label}</span>
                  </button>
                );
              })}
            </div>
          </FloatingFocusManager>
        </FloatingPortal>
      )}
    </>
  );
}
