# UI Font and Inspector Spacing Design

## Goal

Make the desktop editor feel more native to macOS by switching only the
application chrome to the platform UI font and tightening the spacing of the
controls above the right inspector.

## UI Font

- Change the global UI `--font-sans` token to:
  `-apple-system, BlinkMacSystemFont, "SF Pro Text", "Helvetica Neue", sans-serif`.
- This change applies to DOM-based UI: panels, fields, toolbar, menus, dialogs,
  and other application chrome.
- Do not change the canvas text model, bundled Inter files, renderer font
  bootstrap, imported-text fallback, or default font for authored canvas text.
- Keep the existing display-font token and font loading intact; removing font
  assets or Google Font links is outside scope.

## Inspector Control Spacing

- Keep the control cluster `12px` from the viewport right edge and at its current
  vertical position.
- Reduce the gap between the zoom percentage and inspector toggle from `8px` to
  `4px`.
- Keep the zoom percentage backgroundless.
- Reduce the zoom indicator's minimum width to `36px` and remove unnecessary
  horizontal padding.
- Keep the inspector toggle at `32px × 32px`.
- Preserve the current state treatment: light gray while the inspector is
  visible, white while hidden.

## Verification

- DOM UI resolves through the system font stack.
- Canvas font defaults and renderer font registration remain Inter-based.
- The zoom and toggle controls render with a `4px` gap and a `36px` minimum zoom
  width.
- Existing inspector-control behavior tests continue to pass.
- Formatting and `git diff --check` pass for touched files.
