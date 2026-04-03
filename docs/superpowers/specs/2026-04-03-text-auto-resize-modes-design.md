# Text Auto-Resize Modes — Phase 2 Design

## Overview

Phase 2 adds auto-resize mode transitions and per-mode handle visibility to text nodes. Phase 1 (inline editing, creation, cursor/selection) is already implemented.

## Current State

- `TextComponent.autoResize` field exists: `'width' | 'height' | 'fixed'`, default `'width'`
- Phase 1 implements: auto-width (click-create), auto-height (drag-create), and `resizeNodeToFit` in `TextEditingManager`
- Current resize handles (TransformInteraction, SelectionRenderer) have no text-node awareness

## Mode Transition Table

| Current mode | Action | New mode |
|---|---|---|
| auto-width | drag side handle (L/R) | auto-height (width = dragged, height auto) |
| auto-height | drag side handle (L/R) | auto-height (width changed, stays auto-height) |
| auto-height | drag corner handle | fixed (both dimensions manual) |
| fixed | any handle | fixed (normal resize) |
| any | dropdown in properties panel | selected mode |

## Visible Handles Per Mode

| Mode | Visible handles |
|---|---|
| auto-width | L, R (2 side handles only) |
| auto-height | L, R, NW, NE, SW, SE (6 — sides + corners) |
| fixed | all 8 |

Hidden handles = hidden hit test (don't respond to click/drag).

## File Changes

### 1. SelectionRenderer

Filter visible handles based on `autoResize` of selected text node. Read node type and `autoResize` via `CanvasStateProvider` — never import stores.

### 2. TransformInteraction

After resizing a text node, set `autoResize` according to the transition table. Check if selected node is text and which handle was dragged. Update via `CanvasStateProvider.updateComponent`.

### 3. TextEditingManager.resizeNodeToFit

Make callable outside of editing (e.g., after mode change from dropdown). Currently only called during `onInput` and `enterEditing`. Expose through `CanvasStateProvider` bridge so the web layer can trigger it.

### 4. Properties Panel (TextInputs.tsx)

Add dropdown for auto-width / auto-height / fixed. On change:
- **auto-width**: width and height recalculated from text measurement
- **auto-height**: width stays, height recalculated
- **fixed**: both dimensions stay as-is

Uses domain hooks (`useText`, `useSceneActions`) — never imports stores directly.

### 5. TextShape

No changes needed — already respects `autoResize` for wordWrap.

## Architecture Notes

- SelectionRenderer reads node info through `CanvasStateProvider`
- TransformInteraction updates `autoResize` via `CanvasStateProvider.updateComponent`
- Properties panel uses domain hooks — never imports stores directly
- `resizeNodeToFit` logic stays in renderer (TextEditingManager) — called via `CanvasStateProvider` bridge when needed from web layer
