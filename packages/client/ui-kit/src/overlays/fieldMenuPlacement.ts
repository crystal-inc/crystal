import { type SizeOptions } from './floating';

/** The box a value is read in, for a trigger that takes only its end: its `InputRow`. */
const FIELD_SELECTOR = '[data-field]';

/** The field a trigger stands in, when it is not a field itself. */
export function enclosingField(trigger: Element | null): Element | null {
  return trigger?.closest(FIELD_SELECTOR) ?? null;
}

/**
 * Sizes a `FieldMenu` after the field it comes out of: as wide, unless an option
 * needs more (up to `maxWidth`), with rows as tall, corners as round and text
 * of the same size and inset, whatever density the field stands in.
 */
export function fieldMenuSize(maxWidth = 0): SizeOptions['apply'] {
  return ({ rects, placement, availableHeight, availableWidth, elements }) => {
    const { floating, reference } = elements;
    const room = Math.max(0, availableWidth);
    const fieldWidth = rects.reference.width;
    floating.style.minWidth = `${Math.min(fieldWidth, room)}px`;
    floating.style.maxWidth = `${Math.min(Math.max(fieldWidth, maxWidth), room)}px`;
    floating.style.maxHeight = `${Math.max(0, availableHeight)}px`;
    floating.toggleAttribute(
      'data-overhang',
      rects.floating.width > fieldWidth + 0.5,
    );
    const field =
      reference instanceof Element ? reference : reference.contextElement;
    if (!field) return;
    const style = getComputedStyle(field);
    floating.style.setProperty(
      '--field-height',
      `${Math.round(rects.reference.height)}px`,
    );
    floating.style.setProperty('--field-inset', style.paddingLeft);
    floating.style.setProperty('--field-text', style.fontSize);
    // The corners away from the menu: those towards it are straight while it is open.
    floating.style.setProperty(
      '--field-radius',
      placement.startsWith('top')
        ? style.borderBottomLeftRadius
        : style.borderTopLeftRadius,
    );
  };
}

/** The least a row is tall, however low its field (`.field-menu-row`). */
const MIN_ROW_HEIGHT = 24;

/** How tall the rows of this field's `FieldMenu` are, for a list that mounts only those in view. */
export function fieldMenuRowHeight(field: HTMLElement): number {
  return Math.max(MIN_ROW_HEIGHT, field.offsetHeight);
}
