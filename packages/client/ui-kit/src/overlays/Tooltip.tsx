import {
  cloneElement,
  createContext,
  use,
  useCallback,
  useState,
  type HTMLAttributes,
  type ReactElement,
  type ReactNode,
  type Ref,
} from 'react';
import { cn } from '../utils/cn';
import { OverlayPortal } from './OverlayProvider';
import {
  autoUpdate,
  useClick,
  useDismiss,
  useFloating,
  useFloatingNodeId,
  useFocus,
  useHover,
  useInteractions,
  useMergeRefs,
} from './floating';
import { overlayMiddleware } from './overlayMiddleware';

type TriggerProps = HTMLAttributes<Element> & {
  ref?: Ref<Element>;
  'data-tooltip-field'?: string;
};

const FIELD_SELECTOR = '[data-tooltip-field]';
const TEXT_INPUT_SELECTOR = 'input, textarea, [contenteditable="true"]';

type TooltipSize = 'default' | 'compact';

const TooltipSizeContext = createContext<TooltipSize>('default');

export function TooltipSizeProvider({
  size,
  children,
}: {
  size: TooltipSize;
  children: ReactNode;
}) {
  return <TooltipSizeContext value={size}>{children}</TooltipSizeContext>;
}

export type TooltipProps = {
  /** Display text already formatted for the current platform. */
  shortcut?: string;
  /** Override the surrounding surface's tooltip size. */
  size?: TooltipSize;
  /** The side it opens on. Rows of a list open theirs beside the list, clear of the next row. */
  placement?: 'bottom' | 'right';
  /** Show the hint on hover and focus, or toggle it with a click. */
  triggerOn?: 'hover' | 'click';
  /** Hide the hint while a text input in the trigger has focus. */
  hideOnInputFocus?: boolean;
  /** Let movement within the trigger open a hint that was temporarily disabled. */
  openOnMouseMove?: boolean;
  /** A rendered anchor when the trigger has no box of its own. */
  getAnchor?: (trigger: Element, event?: Event) => Element | null;
  /** A DOM element, a component that forwards its ref and DOM props, or inline text. */
  children: ReactElement<TriggerProps> | string;
} & (
  | {
      /** Visible label and fallback accessible name for an icon-only trigger. */
      label: string;
      description?: never;
      text?: never;
    }
  | {
      /** Visible hint that supplements the trigger's existing name or text. */
      description: string;
      label?: never;
      text?: never;
    }
  | {
      /** Visual hint repeating text already available to assistive technology. */
      text: string;
      label?: never;
      description?: never;
    }
);

const middleware = overlayMiddleware({
  gap: 2,
  applySize({ availableWidth, elements }) {
    elements.floating.style.maxWidth = `${Math.max(0, availableWidth)}px`;
  },
});

/** Shows a short hint next to its trigger. */
export function Tooltip({
  label,
  description,
  text,
  shortcut,
  size,
  placement = 'bottom',
  triggerOn = 'hover',
  hideOnInputFocus = false,
  openOnMouseMove = false,
  getAnchor,
  children,
}: TooltipProps) {
  const inheritedSize = use(TooltipSizeContext);
  const trigger =
    typeof children === 'string' ? <span>{children}</span> : children;
  const content = label ?? description ?? text;
  const enabled = Boolean(content);
  const clickToOpen = triggerOn === 'click';
  const [open, setOpen] = useState(false);
  const [fieldAnchor, setFieldAnchor] = useState<Element | null>(null);
  const findFieldAnchor = useCallback((element: Element | null) => {
    setFieldAnchor(element?.closest(FIELD_SELECTOR) ?? null);
  }, []);
  if (!enabled && open) setOpen(false);
  const nodeId = useFloatingNodeId();
  const {
    context,
    elements,
    refs: { setReference, setFloating, setPositionReference },
    floatingStyles,
    isPositioned,
  } = useFloating<Element>({
    nodeId,
    open: enabled && open,
    onOpenChange(next, event) {
      const reference = elements.domReference;
      if (next && reference) {
        const focused = reference.ownerDocument.activeElement;
        if (
          hideOnInputFocus &&
          focused?.matches(TEXT_INPUT_SELECTOR) &&
          reference.contains(focused)
        )
          return;
        if (
          reference.parentElement?.closest(
            '[data-tooltip-suppress-descendants]',
          )
        )
          return;
        if (getAnchor) setPositionReference(getAnchor(reference, event));
        else if (fieldAnchor) setPositionReference(fieldAnchor);
      }
      setOpen(next);
    },
    placement,
    whileElementsMounted: autoUpdate,
    middleware,
  });
  const hover = useHover(context, {
    enabled: enabled && !clickToOpen,
    mouseOnly: true,
    move: openOnMouseMove,
    delay: { open: 350 },
  });
  const focus = useFocus(context, { enabled: enabled && !clickToOpen });
  const click = useClick(context, { enabled: enabled && clickToOpen });
  const dismiss = useDismiss(context, {
    enabled,
    outsidePress: clickToOpen,
    referencePress: !clickToOpen,
  });
  const { getReferenceProps, getFloatingProps } = useInteractions([
    hover,
    click,
    {
      reference: {
        ...focus.reference,
        onFocus(event) {
          if (
            !clickToOpen &&
            hideOnInputFocus &&
            event.target.matches(TEXT_INPUT_SELECTOR) &&
            event.currentTarget.contains(event.target)
          ) {
            setOpen(false);
            return;
          }
          if (event.target === event.currentTarget) {
            focus.reference?.onFocus?.(event);
          }
        },
      },
    },
    dismiss,
  ]);
  const ref = useMergeRefs([setReference, findFieldAnchor, trigger.props.ref]);
  const triggerLabel =
    trigger.props['aria-label'] ??
    (trigger.props['aria-labelledby'] ? undefined : label || undefined);
  const descriptionId = context.floatingId;
  const accessibleDescription = enabled
    ? [description, shortcut].filter(Boolean).join(' ')
    : '';
  const existingDescription = trigger.props['aria-describedby'];
  const describedBy = accessibleDescription
    ? [existingDescription, descriptionId].filter(Boolean).join(' ')
    : existingDescription;

  return (
    <>
      {cloneElement(trigger, {
        ...getReferenceProps(trigger.props),
        ref,
        'data-tooltip-trigger': enabled ? '' : undefined,
        'aria-label': triggerLabel,
        'aria-describedby': describedBy,
        'aria-expanded':
          enabled && clickToOpen ? open : trigger.props['aria-expanded'],
      })}
      {enabled && (open || accessibleDescription) && (
        <OverlayPortal nodeId={nodeId}>
          {accessibleDescription && (
            <span id={descriptionId} data-tooltip-description='' hidden>
              {accessibleDescription}
            </span>
          )}
          {open && (
            <span
              {...getFloatingProps()}
              ref={setFloating}
              role='tooltip'
              aria-hidden='true'
              style={{
                ...floatingStyles,
                visibility: isPositioned ? undefined : 'hidden',
              }}
              className={cn(
                'z-[1200] inline-flex w-max items-baseline border border-transparent bg-[#202020] font-sans font-normal text-white shadow-[0_2px_6px_#0001,0_9px_25px_-8px_#0004] dark:bg-[#ebebeb] dark:text-[#161616] forced-colors:border-[CanvasText]',
                clickToOpen ? 'select-text' : 'pointer-events-none',
                (size ?? inheritedSize) === 'compact'
                  ? 'gap-[7px] rounded-[6px] px-1.5 py-[3px] text-caption leading-[14px]'
                  : 'gap-[9px] rounded-[7px] px-2 py-[5px] text-label leading-4',
              )}
            >
              <span className='min-w-0 whitespace-pre-line [overflow-wrap:anywhere]'>
                {content}
              </span>
              {shortcut && (
                <>
                  {' '}
                  <kbd className='shrink-0 whitespace-nowrap font-sans text-caption leading-[inherit] font-normal opacity-70'>
                    {shortcut}
                  </kbd>
                </>
              )}
            </span>
          )}
        </OverlayPortal>
      )}
    </>
  );
}

/** A field and its actions share one tooltip position below the field. */
export function FieldTooltip({
  text,
  disabled = false,
  children,
}: {
  text: string;
  disabled?: boolean;
  children: ReactElement<TriggerProps>;
}) {
  const [overAction, setOverAction] = useState(false);
  return (
    <Tooltip
      text={disabled || overAction ? '' : text}
      hideOnInputFocus
      openOnMouseMove
    >
      {cloneElement(children, {
        'data-tooltip-field': '',
        onMouseOver(event) {
          children.props.onMouseOver?.(event);
          if (
            event.target instanceof Element &&
            event.currentTarget.contains(event.target)
          ) {
            const trigger = event.target.closest('[data-tooltip-trigger]');
            setOverAction(
              trigger !== null &&
                trigger !== event.currentTarget &&
                event.currentTarget.contains(trigger),
            );
          }
        },
        onMouseLeave(event) {
          children.props.onMouseLeave?.(event);
          setOverAction(false);
        },
      })}
    </Tooltip>
  );
}
