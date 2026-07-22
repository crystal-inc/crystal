# Canvas Top-Left Corner Design

## Goal

Make the desktop editor shell read as one continuous `#f8f8f8` frame, with the canvas entering that frame as a separate surface through a 16 px rounded top-left corner.

## Visual behavior

- The editor top bar uses the same `#f8f8f8` fill as the left panel.
- The top bar has no bottom border, stroke, or shadow.
- The canvas region has a 16 px top-left radius only.
- The right panel, traffic lights, toolbar, and existing panel spacing remain unchanged.

## Rendering approach

An outer canvas shell stays `relative`. Inside it, a full-size wrapper owns the semantic 16 px top-left radius and `overflow: hidden` clipping for DOM overlays. Because the actual renderer is a native Metal layer below the transparent webview, the shell also renders a decorative corner mask as a sibling of that clipped wrapper. Keeping the mask outside the clipped wrapper lets it paint the pixels that lie outside the rounded canvas edge.

The mask is a 16×16 inverse quarter-circle: a radial gradient centered at its bottom-right corner is transparent for the inner 16 px quarter-circle and `#f8f8f8` outside it. It is not a plain rounded square. It is `aria-hidden`, pointer-transparent, and explicitly layered above the renderer but below interactive canvas overlays. The stacking contract is renderer/web canvas → inverse-corner mask → interactive overlays.

This avoids changing `CAMetalLayer` configuration. The mask must not affect pointer input, canvas geometry, or the right-panel layout.

## Testing

- A focused editor-layout DOM test asserts the top bar fill and absence of border classes.
- A focused canvas-shell DOM test asserts the 16 px top-left radius plus the mask's `#f8f8f8` fill, inverse-quarter-circle gradient, `aria-hidden`, and `pointer-events: none` contract.
- Existing canvas geometry and editor layout tests remain green.
- A macOS visual smoke check confirms that native Metal content is hidden outside the rounded corner after initial mount and after a window resize.
