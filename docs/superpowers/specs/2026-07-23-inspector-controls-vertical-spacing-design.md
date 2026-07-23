# Inspector Controls Vertical Spacing

## Goal

Correct the vertical spacing of the zoom label and inspector visibility button
above the right inspector without changing the reserved 42 px control band or
the inspector position.

## Geometry

The control band starts below the 42 px top bar and ends at the inspector's
existing `topOffset` of 84 px. The controls remain positioned at `top: 48px`.

- Reserved band: 42 px
- Control height: 30 px
- Space above controls: 6 px
- Space below controls: 6 px

Both the visible toggle button and the zoom output use a 30 px height so their
contents remain vertically aligned. The toggle icon remains 16 px.

## Scope

Only the vertical sizing of `InspectorControls` changes. The following remain
unchanged:

- right inspector `topOffset`
- controls `top` and `right` positioning
- horizontal gap and zoom width
- button state colors, shadow, rounding, and interaction behavior
- canvas zoom behavior and inspector collapse behavior

## Verification

The focused DOM test should assert:

- controls remain at `top: 48px`
- zoom output uses a 30 px height
- inspector toggle uses a 30 px square size
- existing zoom and inspector visibility behavior still passes
