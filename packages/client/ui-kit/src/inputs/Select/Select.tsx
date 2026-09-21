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

interface SelectBaseProps {
  /** Flat options, or nested `{ label, options }` groups for a tree. */
  options: SelectNode[];
  className?: string;
  /** Visual treatment for the trigger. The menu surface stays unchanged. */
  appearance?: 'surface' | 'plain';
  /** Inline z-index for the portaled menu when nested inside another overlay. */
  menuZIndex?: number;
  /** Keep an icon-sized trigger while leaving enough room for option labels. */
  menuMinWidth?: number;
  /** Shown on the trigger when nothing is selected. */
  placeholder?: string;
  /**
   * Inert: the trigger still shows its summary but will not open.
   *
   * For "there is nothing to choose from yet" — an empty menu is a worse answer
   * than no menu. Deliberately NOT dimmed: the summary is still true and worth
   * reading, so it is only the OPENING that is withheld.
   */
  disabled?: boolean;
  'aria-label'?: string;
}

/** One value at a time — the native `<select>` shape, and the default. */
interface SelectSingleProps extends SelectBaseProps {
  multiple?: false;
  value: string;
  onChange: (value: string) => void;
  values?: never;
  onToggle?: never;
  summary?: never;
}

/** Several values at once — the native `<select multiple>` shape. */
interface SelectMultipleProps extends SelectBaseProps {
  multiple: true;
  /** The selected leaf values. Order is the caller's. */
  values: readonly string[];
  /**
   * The leaf the user acted on — fired for an already-selected value too, so
   * the caller can deselect it. What "toggled" MEANS is the caller's: nothing
   * here assumes plain set membership, which is what lets a domain with its own
   * exclusivity rules (one active Token Theme per Group) drive this control.
   */
  onToggle: (value: string) => void;
  /**
   * Trigger text for the current selection, when the domain has a better name
   * for it than a list ("2 active themes"). Defaults to the selected leaves.
   */
  summary?: string;
  value?: never;
  onChange?: never;
}

/**
 * The two modes are mutually exclusive by construction: each branch declares
 * the other's props as `never`, so no caller can pass a single value and a
 * value set together and leave the component to pick a winner. Pinned by
 * `__tests__/inputs/Select.types.test.ts`.
 */
export type SelectProps = SelectSingleProps | SelectMultipleProps;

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
 *
 * `multiple` mirrors the native attribute: several leaves can be selected, the
 * menu stays open across picks, and the listbox reports `aria-multiselectable`.
 * Only the SELECTION semantics change — grouping, navigation and typeahead are
 * the same derivation in both modes.
 */
export function Select(props: SelectProps): JSX.Element {
  const {
    options,
    className,
    appearance = 'surface',
    disabled = false,
    menuZIndex,
    menuMinWidth,
    placeholder = '',
    'aria-label': ariaLabel,
  } = props;
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState<number | null>(null);

  const { items, leafValues, leafLabels } = flattenSelect(options);
  // One derivation for both modes: single mode is the cardinality-1 case.
  const selectedValues = props.multiple ? props.values : [props.value];
  const selected = new Set(selectedValues);
  const selectedPaths = selectedValues.flatMap((selectedValue) => {
    const path = findSelectPath(options, selectedValue);
    return path === undefined ? [] : [path];
  });
  const joinedPaths = selectedPaths.join(', ');
  const selectedLabel = props.multiple
    ? (props.summary ?? (joinedPaths === '' ? undefined : joinedPaths))
    : selectedPaths[0];
  // `-1` (the controlled value isn't among the options) → null, so list-nav
  // seeds no initial selection instead of indexing `listRef[-1]`.
  const firstSelected = selectedValues[0];
  const selectedIndex =
    firstSelected === undefined ? -1 : leafValues.indexOf(firstSelected);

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

  const { getReferenceProps, getFloatingProps, getItemProps } = useInteractions(
    [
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
        // way a native <select> selects on type. A CLOSED multiple select has no
        // single value to replace, and toggling one on a keystroke would be an
        // edit the user never saw — so it does nothing until the list is open.
        onMatch: open
          ? setActiveIndex
          : props.multiple
            ? undefined
            : (index) => {
                const next = leafValues[index];
                if (next !== undefined) {
                  props.onChange(next);
                  setOpen(false);
                }
              },
      }),
    ],
  );

  // Picking in `multiple` mode keeps the menu open — several picks are one
  // visit, and closing after each would defeat the mode.
  const choose = (next: string) => {
    if (props.multiple) {
      props.onToggle(next);
      return;
    }
    props.onChange(next);
    setOpen(false);
  };

  return (
    <>
      <button
        ref={refs.setReference}
        type='button'
        value={props.multiple ? undefined : props.value}
        role='combobox'
        aria-label={ariaLabel}
        aria-haspopup='listbox'
        aria-expanded={open}
        aria-disabled={disabled || undefined}
        // `aria-disabled` rather than `disabled`: the trigger keeps its place in
        // the tab order and still reads its summary out, it just has nothing to
        // open. Floating UI's reference props are withheld so no interaction
        // reaches the open state at all.
        {...(disabled ? {} : getReferenceProps())}
        className={cn(
          'relative flex h-7 items-center text-left text-label transition-colors',
          appearance === 'plain'
            ? 'pl-0 pr-4 text-app-label-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary'
            : 'rounded-md pl-2 pr-6 text-foreground-secondary focus:outline-none focus:ring-1 focus:ring-primary',
          disabled ? 'cursor-default' : 'cursor-pointer',
          className,
        )}
        style={{
          background:
            appearance === 'plain' ? 'transparent' : 'var(--panel-input-bg)',
        }}
      >
        <span className='truncate'>{selectedLabel ?? placeholder}</span>
        <ChevronDown
          size={10}
          className={cn(
            'pointer-events-none absolute top-1/2 -translate-y-1/2',
            appearance === 'plain'
              ? 'right-0 text-app-label-muted'
              : 'right-2 text-foreground-muted',
          )}
        />
      </button>

      {open && !disabled && (
        <FloatingPortal>
          <FloatingFocusManager context={context} modal={false}>
            <div
              ref={refs.setFloating}
              {...getFloatingProps()}
              aria-multiselectable={props.multiple ? true : undefined}
              style={{
                ...floatingStyles,
                background: 'var(--panel-bg)',
                border: '0.5px solid var(--panel-border)',
                boxShadow: 'var(--panel-shadow)',
                zIndex: menuZIndex,
                minWidth: menuMinWidth,
              }}
              className='z-50 rounded-md p-1 outline-none'
            >
              {items.map((item) => {
                if (item.kind === 'group') {
                  return (
                    <div
                      key={item.key}
                      style={{
                        paddingLeft: INDENT_BASE + item.depth * INDENT_STEP,
                      }}
                      className='pr-3 py-1 text-caption font-semibold uppercase tracking-wide text-[var(--foreground-muted)] select-none'
                    >
                      {item.label}
                    </div>
                  );
                }
                const isSelected = selected.has(item.value);
                const active = activeIndex === item.navIndex;
                return (
                  <button
                    key={item.key}
                    type='button'
                    role='option'
                    aria-selected={isSelected}
                    ref={(node) => {
                      listRef.current[item.navIndex] = node;
                    }}
                    tabIndex={active ? 0 : -1}
                    {...getItemProps({ onClick: () => choose(item.value) })}
                    style={{
                      paddingLeft: INDENT_BASE + item.depth * INDENT_STEP,
                    }}
                    className={cn(
                      'flex h-7 w-full items-center gap-1.5 rounded-[5px] pr-2 text-left text-label outline-none transition-colors',
                      isSelected
                        ? 'bg-[var(--panel-bg)] text-foreground ring-1 ring-inset ring-[var(--panel-border)]'
                        : active
                          ? 'bg-[var(--panel-bg)] text-foreground ring-1 ring-inset ring-[var(--panel-border)]'
                          : 'text-foreground-secondary hover:bg-[var(--panel-bg)] hover:text-foreground hover:ring-1 hover:ring-inset hover:ring-[var(--panel-border)]',
                    )}
                  >
                    <span className='w-3 shrink-0 flex items-center justify-center'>
                      {isSelected && <Check size={12} />}
                    </span>
                    <span className='truncate'>{item.label}</span>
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
