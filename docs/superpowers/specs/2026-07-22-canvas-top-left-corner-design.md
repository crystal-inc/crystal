# Canvas Top-Left Corner Design

## Goal

Make the desktop editor shell read as one continuous `#f8f8f8` frame, with the canvas entering that frame as a separate surface through a 16 px rounded top-left corner.

## Visual behavior

- The editor top bar uses the same `#f8f8f8` fill as the left panel.
- The top bar has no bottom border, stroke, or shadow.
- The canvas region has a 16 px top-left radius only.
- The right panel, traffic lights, toolbar, and existing panel spacing remain unchanged.

## Rendering approach

The canvas wrapper owns the semantic 16 px radius and clipping for DOM overlays. Because the actual renderer is a native Metal layer below the transparent webview, a pointer-transparent `#f8f8f8` corner mask covers the part of the rectangular Metal surface that lies outside the rounded corner. This avoids changing `CAMetalLayer` configuration and keeps macOS and web behavior aligned.

The mask is decorative, remains above the renderer, and stays below interactive canvas overlays. It must not affect pointer input or canvas geometry.

## Testing

- A focused editor-layout DOM test asserts the top bar fill and absence of border classes.
- A focused canvas-shell DOM test asserts the 16 px top-left radius and decorative, pointer-transparent corner mask.
- Existing canvas geometry and editor layout tests remain green.

