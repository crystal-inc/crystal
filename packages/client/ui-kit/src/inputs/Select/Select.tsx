// Floating UI's `setReference` / `setFloating` are stable CALLBACK refs (not a
// `.current` read during render), but the React Compiler's `react-hooks/refs`
// heuristic mis-flags them: the same documented exception `Dialog` /
// `ContextMenu` carry. Disable it for this file.
/* eslint-disable react-hooks/refs */
import {
  useRef,
  useState,
  type AriaAttributes,
  type JSX,
  type ReactNode,
} from 'react';
import { useMountEffect } from '@repo/shared/react';
import { Check } from '../../icons';
import { cn } from '../../utils/cn';
import { OverflowFadeText } from '../../layout/OverflowFadeText';
import { FloatingContainer } from '../../containers/FloatingContainer';
import { menuItemClassName } from '../../overlays/menuItemClassName';
import {
  MENU_ROW_RADIUS_CLASS_NAME,
  MENU_SURFACE_PADDING_CLASS_NAME,
  MENU_SURFACE_RADIUS,
} from '../../overlays/menuSurfaceMetrics';
import {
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
  /** Flat options, or nested `{ label, options }` groups for a tree. */
  options: SelectNode[];
  /** Transient option hover / keyboard focus; null on dismissal or selection. */
  onOptionActivity?: (value: string | null) => void;
  className?: string;
  /** Visual treatment for the trigger. The menu surface stays unchanged. */
  appearance?: 'surface' | 'plain';
  /** The menu's surface: the panel's own, the editor's inverted floating card, or the light
   *  chrome card `ContextMenu appearance='toolbar'` draws (the dashboard's menus). */
  menuSurface?: 'panel' | 'floating' | 'toolbar';
  /** Menu width may exceed the trigger, while remaining inside the viewport. */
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
  /** Inline z-index for the portaled menu when nested inside another overlay. */
  menuZIndex?: number;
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

const INDENT_BASE = 8;
const INDENT_STEP = 12;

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
    menuSurface = 'panel',
    menuMinWidth = 0,
    leadingIcon,
    trigger: triggerVariant = 'label',
    tooltip,
    fadeText = false,
    chevronSize = 10,
    selectionLabel = 'path',
    disabled = false,
    menuZIndex,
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

  const nodeId = useFloatingNodeId();
  const { refs, floatingStyles, context } = useFloating({
    nodeId,
    open,
    onOpenChange: changeOpen,
    placement: 'bottom-start',
    whileElementsMounted: autoUpdate,
    middleware: overlayMiddleware({
      gap: menuSurface === 'panel' ? 4 : 6,
      applySize({ rects, availableHeight, availableWidth, elements }) {
        // Long option labels can have more room than the compact trigger.
        elements.floating.style.width = `${Math.min(Math.max(rects.reference.width, menuMinWidth), Math.max(0, availableWidth))}px`;
        elements.floating.style.maxHeight = `${Math.max(0, availableHeight)}px`;
      },
    }),
  });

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
                className={cn(
                  'my-1 border-t',
                  menuSurface === 'floating'
                    ? 'border-app-inverted-foreground/15'
                    : menuSurface === 'toolbar'
                      ? 'mx-2 border-foreground/8'
                      : 'border-[var(--panel-border)]',
                )}
              />
            );
          }
          if (item.kind === 'group') {
            return (
              <div
                key={item.key}
                style={{
                  paddingLeft:
                    (menuSurface === 'floating' ? 10 : INDENT_BASE) +
                    item.depth * INDENT_STEP,
                }}
                className={cn(
                  'pr-3 py-1 text-caption font-semibold uppercase tracking-wide select-none',
                  menuSurface === 'floating'
                    ? 'text-app-inverted-foreground/50'
                    : 'text-foreground-muted',
                )}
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
                  paddingLeft:
                    (menuSurface === 'floating' ? 10 : INDENT_BASE) +
                    item.depth * INDENT_STEP,
                }}
                className={cn(
                  'pr-3 py-1 text-caption leading-4 select-none',
                  menuSurface === 'floating'
                    ? 'text-app-inverted-foreground/60'
                    : 'text-foreground-muted',
                )}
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
                menuSurface === 'toolbar' && item.depth === 0
                  ? undefined
                  : {
                      paddingLeft:
                        (menuSurface === 'panel' ? INDENT_BASE : 10) +
                        item.depth * INDENT_STEP,
                    }
              }
              className={
                menuSurface === 'toolbar'
                  ? cn(
                      menuItemClassName('interactive', undefined, {
                        density: 'comfortable',
                        selectionSurface: 'toolbar',
                      }),
                      'outline-none',
                      isSelected
                        ? 'bg-[var(--app-toolbar-active-bg)] text-foreground'
                        : active && 'bg-app-control-hover text-foreground',
                    )
                  : cn(
                      'flex w-full items-center gap-1.5 pr-2 text-left outline-none transition-colors',
                      MENU_ROW_RADIUS_CLASS_NAME,
                      menuSurface === 'floating'
                        ? 'min-h-8 py-1.5 text-section-label font-medium text-app-inverted-foreground hover:bg-app-inverted-foreground/10 focus-visible:ring-2 focus-visible:ring-app-inverted-foreground/30'
                        : 'h-7 text-label',
                      menuSurface === 'floating'
                        ? isSelected || active
                          ? 'bg-app-inverted-foreground/10'
                          : undefined
                        : isSelected
                          ? 'bg-[var(--panel-bg)] text-foreground ring-1 ring-inset ring-[var(--panel-border)]'
                          : active
                            ? 'bg-[var(--panel-bg)] text-foreground ring-1 ring-inset ring-[var(--panel-border)]'
                            : 'text-foreground-secondary hover:bg-[var(--panel-bg)] hover:text-foreground hover:ring-1 hover:ring-inset hover:ring-[var(--panel-border)]',
                    )
              }
            >
              {menuSurface === 'toolbar' ? null : (
                <span className='w-3 shrink-0 flex items-center justify-center'>
                  {isSelected && <Check size={12} />}
                </span>
              )}
              {item.icon ? (
                <span
                  aria-hidden='true'
                  className='flex size-3.5 shrink-0 items-center justify-center'
                  style={accentStyle}
                >
                  {item.icon}
                </span>
              ) : null}
              {fadeText && menuSurface !== 'floating' ? (
                <OverflowFadeText style={accentStyle}>
                  {item.label}
                </OverflowFadeText>
              ) : (
                <span
                  style={accentStyle}
                  className={
                    menuSurface === 'floating'
                      ? 'min-w-0 flex-1 break-words'
                      : 'truncate'
                  }
                >
                  {item.label}
                </span>
              )}
            </button>
          );
        })
      : null;

  const trigger = (
    <SelectTrigger
      ref={refs.setReference}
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
              style={{
                ...floatingStyles,
                ...(menuSurface === 'panel'
                  ? {
                      background: 'var(--panel-bg)',
                      border: '0.5px solid var(--panel-border)',
                      boxShadow: 'var(--panel-shadow)',
                    }
                  : {}),
                zIndex: menuZIndex,
                minWidth: menuMinWidth,
              }}
              className={cn(
                'z-50 outline-none',
                menuSurface === 'panel' && 'rounded-md p-1',
              )}
            >
              {menuSurface === 'floating' ? (
                <FloatingContainer
                  tone='inverted'
                  className='overflow-y-auto p-1.5'
                  style={{ maxHeight: 'inherit' }}
                >
                  {menuItems}
                </FloatingContainer>
              ) : menuSurface === 'toolbar' ? (
                <FloatingContainer
                  tone='light'
                  radius={MENU_SURFACE_RADIUS}
                  className={cn(
                    'flex flex-col gap-0.5 overflow-y-auto',
                    MENU_SURFACE_PADDING_CLASS_NAME,
                  )}
                  style={{ maxHeight: 'inherit' }}
                >
                  {menuItems}
                </FloatingContainer>
              ) : (
                menuItems
              )}
            </div>
          </FloatingFocusManager>
        </OverlayPortal>
      )}
    </>
  );
}
