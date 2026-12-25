// Floating UI's `setReference` / `setFloating` are stable CALLBACK refs (not a
// `.current` read during render), but the React Compiler's `react-hooks/refs`
// heuristic mis-flags them: the same documented exception `Dialog` /
// `ContextMenu` carry. Disable it for this file.
/* eslint-disable react-hooks/refs */
import {
  useCallback,
  useRef,
  useState,
  type AriaAttributes,
  type JSX,
  type ReactNode,
} from 'react';
import { useMountEffect } from '@repo/shared/react';
import { Check } from '../../icons';
import { OverflowFadeText } from '../../layout/OverflowFadeText';
import { cn } from '../../utils/cn';
import {
  MENU_ICON_CLASS_NAME,
  MENU_LABEL_CLASS_NAME,
  MENU_LAYER_CLASS_NAME,
  MENU_NOTE_CLASS_NAME,
  MENU_SEPARATOR_CLASS_NAME,
  MENU_TRAILING_CLASS_NAME,
  FIELD_MENU_ROW_CLASS_NAME,
  FieldMenu,
  MenuCard,
  enclosingField,
  fieldMenuSize,
  menuSide,
  menuRowClassName,
  useFloating,
  useInteractions,
  useClick,
  useRole,
  useListNavigation,
  useTypeahead,
  autoUpdate,
  overlayMiddleware,
  OverlayPortal,
  Tooltip,
  useFloatingNodeId,
  useOverlayInteractions,
  FloatingFocusManager,
} from '../../overlays';
import { SelectTrigger } from './SelectTrigger';
import { type SelectNode, flattenSelect, findSelectPath } from './types';

interface SelectBaseProps extends Pick<
  AriaAttributes,
  'aria-invalid' | 'aria-describedby'
> {
  /** The trigger's id, for a label of its own. */
  id?: string;
  /** Flat options, or nested `{ label, options }` groups for a tree. */
  options: SelectNode[];
  /** Transient option hover / keyboard focus; null on dismissal or selection. */
  onOptionActivity?: (value: string | null) => void;
  className?: string;
  /**
   * Visual treatment for the trigger. A `surface` is a field, and its menu comes
   * out of it; so does the menu of a `plain` trigger inside an `InputRow`, out
   * of the whole row. Any other opens on a card of its own.
   */
  appearance?: 'surface' | 'plain';
  /** A menu on a card is as wide as its trigger or its longest option; no narrower than this. */
  menuMinWidth?: number;
  /** Optional icon before the current selection. */
  leadingIcon?: ReactNode;
  /** Show the selected option's icon as a compact trigger. Defaults to 'label'. */
  trigger?: 'label' | 'icon';
  /** Compact hover and keyboard hint for the closed trigger. */
  tooltip?: string;
  /** Fade clipped labels in the trigger and the single-line menu rows. */
  fadeText?: boolean;
  /** The trigger's disclosure chevron, in px. Defaults to the panel's compact 10. */
  chevronSize?: number;
  /**
   * How the closed trigger names a nested selection: its whole `/`-joined
   * group path (the default, unambiguous), or just the chosen option when
   * something else, a `leadingIcon`, already says which group it is in.
   */
  selectionLabel?: 'path' | 'option';
  /** Called with the new open state whenever the menu opens or closes. */
  onOpenChange?: (open: boolean) => void;
  /** Shown on the trigger when nothing is selected. */
  placeholder?: string;
  /**
   * Inert: the trigger still shows its summary but will not open.
   *
   * For callers that choose to withhold the menu, e.g. "there is nothing to
   * choose from yet" — an empty menu is a worse answer than no menu.
   * Deliberately NOT dimmed: the summary is still true and worth reading, so
   * it is only the OPENING that is withheld.
   */
  disabled?: boolean;
  'aria-label'?: string;
}

/** One value at a time: the native `<select>` shape, and the default. */
interface SelectSingleProps extends SelectBaseProps {
  multiple?: false;
  value: string;
  onChange: (value: string) => void;
  values?: never;
  onToggle?: never;
  summary?: never;
}

/** Several values at once: the native `<select multiple>` shape. */
interface SelectMultipleProps extends SelectBaseProps {
  multiple: true;
  /** The selected leaf values. Order is the caller's. */
  values: readonly string[];
  /**
   * The leaf the user acted on: fired for an already-selected value too, so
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

const INDENT_STEP = 12;
/** A longer option wraps, unless its trigger is wider still. */
const MENU_MAX_WIDTH = 320;
const sizeFieldMenu = fieldMenuSize(MENU_MAX_WIDTH);

/** Where a row's text starts: under the field's own, or 8px into a card's row. */
function rowStart(attached: boolean, steps: number): string {
  const base = attached ? 'var(--field-inset, 8px) - 4px' : '8px';
  return `calc(${base} + ${steps * INDENT_STEP}px)`;
}

/** The rows of a top-level group stand under its label, not further in. */
function rowSteps(depth: number): number {
  return Math.max(0, depth - 1);
}

/**
 * Custom dropdown select: a drop-in replacement for a native `<select>` that
 * additionally supports arbitrarily nested groups. Positioned by the shared
 * overlay subsystem (offset/flip/shift/size), so it always stays on screen and
 * scrolls inside if taller than the viewport. Keyboard: open on click/Enter,
 * arrow-key navigation, type-to-jump (typeahead), Enter/click to pick, Escape /
 * outside-click to close. Width is inherited from `className` / the parent, like
 * the native control it replaces.
 *
 * `multiple` mirrors the native attribute: several leaves can be selected, the
 * menu stays open across picks, and the listbox reports `aria-multiselectable`.
 * Only the SELECTION semantics change: grouping, navigation and typeahead are
 * the same derivation in both modes.
 */
export function Select(props: SelectProps): JSX.Element {
  const {
    options,
    className,
    appearance = 'surface',
    menuMinWidth = 0,
    leadingIcon,
    trigger: triggerVariant = 'label',
    tooltip,
    fadeText = false,
    chevronSize = 10,
    selectionLabel = 'path',
    disabled = false,
    placeholder = '',
    'aria-label': ariaLabel,
  } = props;
  const [open, setOpen] = useState(false);
  const activityRef = useRef(props.onOptionActivity);
  activityRef.current = props.onOptionActivity;
  useMountEffect(() => () => activityRef.current?.(null));
  const changeOpen = (next: boolean) => {
    setOpen(next);
    props.onOpenChange?.(next);
    if (!next) props.onOptionActivity?.(null);
  };
  const [activeIndex, setActiveIndex] = useState<number | null>(null);

  const { items, leafValues, leafLabels } = flattenSelect(options);
  // One derivation for both modes: single mode is the cardinality-1 case.
  const selectedValues = props.multiple ? props.values : [props.value];
  const selected = new Set(selectedValues);
  const selectedPaths = selectedValues.flatMap((selectedValue) => {
    if (selectionLabel === 'option') {
      const label = leafLabels[leafValues.indexOf(selectedValue)];
      return label === undefined ? [] : [label];
    }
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
  const iconOnly = triggerVariant === 'icon';
  const selectedItem = iconOnly
    ? items.find(
        (item) => item.kind === 'option' && item.navIndex === selectedIndex,
      )
    : undefined;
  const selectedOption =
    selectedItem?.kind === 'option' ? selectedItem : undefined;

  // An icon by itself is a button, wherever it stands.
  const [inField, setInField] = useState(false);
  const attached = !iconOnly && (appearance === 'surface' || inField);
  const nodeId = useFloatingNodeId();
  const { refs, floatingStyles, context, placement } = useFloating({
    nodeId,
    open,
    onOpenChange: changeOpen,
    placement: 'bottom-start',
    whileElementsMounted: autoUpdate,
    middleware: attached
      ? overlayMiddleware({ attached, applySize: sizeFieldMenu })
      : overlayMiddleware({
          applySize({ rects, availableHeight, availableWidth, elements }) {
            const room = Math.max(0, availableWidth);
            const { style } = elements.floating;
            // A compact trigger's options are read whole, not cut to its width.
            style.minWidth = `${Math.min(Math.max(rects.reference.width, menuMinWidth), room)}px`;
            style.maxWidth = `${Math.min(Math.max(rects.reference.width, menuMinWidth, MENU_MAX_WIDTH), room)}px`;
            style.maxHeight = `${Math.max(0, availableHeight)}px`;
          },
        }),
  });

  const setTrigger = useCallback(
    (node: HTMLButtonElement | null) => {
      const field = enclosingField(node);
      refs.setReference(node);
      refs.setPositionReference(field ?? node);
      if (node) setInField(field !== null);
    },
    [refs],
  );

  const listRef = useRef<Array<HTMLElement | null>>([]);
  // Leaf labels in nav order, for type-to-jump. A ref (not the array) keeps the
  // typeahead interaction stable while the labels track re-renders.
  const labelsRef = useRef<Array<string | null>>(leafLabels);
  labelsRef.current = leafLabels;

  const dismiss = useOverlayInteractions(context, nodeId);
  const { getReferenceProps, getFloatingProps, getItemProps } = useInteractions(
    [
      useClick(context),
      dismiss,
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
        // moving onto the FIRST option instead of past the selected one: a
        // native <select> never behaves that way.
        focusItemOnOpen: true,
      }),
      useTypeahead(context, {
        listRef: labelsRef,
        activeIndex,
        // Open list → move the highlight; closed → pick the match directly, the
        // way a native <select> selects on type. A CLOSED multiple select has no
        // single value to replace, and toggling one on a keystroke would be an
        // edit the user never saw, so it does nothing until the list is open.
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

  // Picking in `multiple` mode keeps the menu open: several picks are one
  // visit, and closing after each would defeat the mode.
  const choose = (next: string) => {
    if (props.multiple) {
      props.onToggle(next);
      return;
    }
    props.onOptionActivity?.(null);
    props.onChange(next);
    changeOpen(false);
  };

  const menuItems =
    open && !disabled
      ? items.map((item) => {
          if (item.kind === 'separator') {
            return (
              <div
                key={item.key}
                role='separator'
                aria-orientation='horizontal'
                className={cn(MENU_SEPARATOR_CLASS_NAME, attached && 'mx-1')}
              />
            );
          }
          if (item.kind === 'group') {
            return (
              <div
                key={item.key}
                style={{ paddingLeft: rowStart(attached, item.depth) }}
                className={MENU_LABEL_CLASS_NAME}
              >
                {item.label}
              </div>
            );
          }
          if (item.kind === 'note') {
            return (
              <div
                key={item.key}
                style={{
                  paddingLeft: rowStart(attached, rowSteps(item.depth)),
                }}
                className={MENU_NOTE_CLASS_NAME}
              >
                {item.text}
              </div>
            );
          }
          const isSelected = selected.has(item.value);
          const active = activeIndex === item.navIndex;
          const accentStyle =
            item.accent === undefined ? undefined : { color: item.accent };
          return (
            <button
              key={item.key}
              type='button'
              role='option'
              value={item.value}
              aria-selected={isSelected}
              ref={(node) => {
                listRef.current[item.navIndex] = node;
              }}
              tabIndex={active ? 0 : -1}
              {...getItemProps({
                onClick: () => choose(item.value),
                onMouseEnter: () => props.onOptionActivity?.(item.value),
                onMouseLeave: () => props.onOptionActivity?.(null),
                onFocus: () => props.onOptionActivity?.(item.value),
              })}
              style={
                item.depth > 1
                  ? { paddingLeft: rowStart(attached, rowSteps(item.depth)) }
                  : undefined
              }
              className={menuRowClassName(
                { highlighted: active },
                attached ? FIELD_MENU_ROW_CLASS_NAME : undefined,
              )}
            >
              {item.icon ? (
                <span
                  aria-hidden='true'
                  className={MENU_ICON_CLASS_NAME}
                  style={accentStyle}
                >
                  {item.icon}
                </span>
              ) : null}
              {fadeText ? (
                <OverflowFadeText style={accentStyle}>
                  {item.label}
                </OverflowFadeText>
              ) : (
                <span
                  style={accentStyle}
                  className='min-w-0 flex-1 [overflow-wrap:anywhere]'
                >
                  {item.label}
                </span>
              )}
              {isSelected ? (
                <span
                  className={cn(MENU_TRAILING_CLASS_NAME, attached && 'pl-1')}
                >
                  <Check
                    aria-hidden='true'
                    size={attached ? 12 : 14}
                    strokeWidth={1.75}
                  />
                </span>
              ) : null}
            </button>
          );
        })
      : null;

  const trigger = (
    <SelectTrigger
      id={props.id}
      ref={setTrigger}
      value={props.multiple ? undefined : props.value}
      aria-label={
        iconOnly
          ? tooltip || (ariaLabel ?? (selectedLabel || placeholder))
          : ariaLabel
      }
      appearance={appearance}
      iconOnly={iconOnly}
      leadingIcon={
        iconOnly ? (selectedOption?.icon ?? leadingIcon) : leadingIcon
      }
      style={
        iconOnly
          ? {
              color:
                selectedOption?.accent ??
                (open ? 'var(--foreground)' : 'var(--app-label-muted)'),
            }
          : undefined
      }
      label={selectedLabel ?? placeholder}
      chevronSize={chevronSize}
      fadeText={fadeText}
      disabled={disabled}
      open={open}
      menuSide={attached ? menuSide(placement) : undefined}
      className={className}
      // `aria-disabled` rather than `disabled`: the trigger keeps its place in
      // the tab order and still reads its summary out, it just has nothing to
      // open. Floating UI's reference props are withheld so no interaction
      // reaches the open state at all.
      {...(disabled ? {} : getReferenceProps())}
      aria-invalid={props['aria-invalid']}
      aria-describedby={props['aria-describedby']}
    />
  );

  return (
    <>
      {tooltip ? (
        <Tooltip text={open ? '' : tooltip}>{trigger}</Tooltip>
      ) : (
        trigger
      )}
      {open && !disabled && (
        <OverlayPortal nodeId={nodeId}>
          <FloatingFocusManager context={context} modal={false}>
            <div
              ref={refs.setFloating}
              {...getFloatingProps()}
              aria-multiselectable={props.multiple ? true : undefined}
              style={{ ...floatingStyles, width: 'max-content' }}
              className={MENU_LAYER_CLASS_NAME}
            >
              {attached ? (
                <FieldMenu placement={placement}>{menuItems}</FieldMenu>
              ) : (
                <MenuCard>{menuItems}</MenuCard>
              )}
            </div>
          </FloatingFocusManager>
        </OverlayPortal>
      )}
    </>
  );
}
