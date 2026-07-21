# Native Unified Bottom Toolbar

## Problem

The current editor toolbar keeps its previous visual structure: four separate glass pills for move, creation tools, secondary actions, and AI. Adding `NSGlassEffectView` underneath those pills makes the material native but does not produce the unified Apple Music-style control bar requested by the user.

The Apple Music reference is an iOS tab bar, not a macOS `NSToolbar`. Glaze still needs toolbar semantics because its items perform editing actions rather than top-level navigation. On macOS, the correct equivalent is a custom floating AppKit glass control group.

## Goal

Replace the four-pill toolbar with one continuous, floating native glass capsule. The selected tool receives one inset, softly tinted selection bubble similar to the selected item in Apple Music. Existing editor behavior, menus, shortcuts, and React state remain intact.

## Non-goals

- Replacing the toolbar with an iOS-style navigation tab bar.
- Moving the toolbar into the macOS title bar.
- Reimplementing all editor commands and pop-up menus as AppKit controls.
- Changing tool semantics, keyboard shortcuts, or canvas behavior.
- Changing the left or right panels.

## Design

### Base toolbar

The normal tool row becomes one horizontal capsule. Move, frame, shape, pen, text, comment, components, and AI controls all live inside this single surface. The old per-group glass backgrounds, borders, shadows, gaps, active dots, and active lift are removed.

Menu chevrons remain part of their corresponding control. The selection bubble covers the complete selectable control, including its chevron. Standalone controls receive a single-control bubble.

The bar keeps desktop editor density: icon controls remain approximately 32–40 points high, while the outer capsule supplies consistent inset padding and a concentric corner radius.

### Active state

Only one inset selection bubble is visible. It tracks the element representing the active editor tool and animates between control rectangles. Its appearance is a subdued native tint rather than the previous blue dot and vertical icon translation. The foreground icon can still use the app accent color where required for state legibility.

When AI mode is active, the selection bubble moves to the AI control. When AI mode is inactive, it identifies the active editor tool.

Hover and pressed feedback stay on the React controls, but remain visually lighter than the selected bubble.

### AI state

AI becomes the final item inside the unified base capsule and no longer moves between rows. Activating AI opens the chat field as a separate auxiliary native glass capsule above the base toolbar. The base toolbar does not compact or split into the former four-pill layout.

### Native rendering

React continues to own icons, input, menus, pointer events, shortcuts, and editor state. It reports three kinds of geometry through the existing Tauri glass capability:

- `bar`: the one outer toolbar capsule;
- `selection`: the active inset bubble;
- `auxiliary`: the optional AI chat capsule.

Each role permits at most one rectangle. The bridge replaces the previous rectangle for a role instead of stacking duplicates during transitions.

On macOS 26 and newer, AppKit renders these surfaces with `NSGlassEffectView` under one `NSGlassEffectContainerView`. The outer bar uses regular Liquid Glass. The selection surface uses a subdued system tint and follows the active control rectangle. The auxiliary surface uses regular Liquid Glass.

The AppKit views remain below the transparent WKWebView, so React controls keep all interaction ownership. Geometry updates follow resize, DOM mutations, and CSS transitions. CSS backgrounds are cleared only after AppKit confirms that the native views exist.

On macOS 13–15, `NSVisualEffectView` provides the outer and auxiliary material and a restrained translucent fill provides the selection bubble. Web and iOS builds retain the CSS fallback.

## Component boundaries

- `Toolbar.tsx` owns the unified DOM layout and AI row behavior.
- Toolbar control components expose the active control rectangle without knowing about Tauri.
- `toolbarGlass.ts` measures semantic surface roles and synchronizes them through `ClientHost.toolbarGlass`.
- `ClientHost` carries role-tagged rectangles without importing Tauri into product code.
- `toolbar_glass.rs` maps semantic roles to AppKit surface styles and owns the macOS view hierarchy.

## Error handling

If native setup is unavailable or an IPC call fails, the toolbar keeps the equivalent unified CSS glass appearance. A failed native update never leaves the toolbar transparent. Unmounting the editor clears native views and restores normal CSS behavior.

## Testing

- DOM tests prove that the base row exposes exactly one `bar` surface and no per-group surfaces.
- DOM tests prove that the active control exposes one `selection` rectangle including its chevron.
- AI tests prove that AI remains in the base bar and that the chat field is an `auxiliary` surface.
- Geometry tests cover role serialization, zero-size filtering, and transition synchronization.
- Native host tests cover role-tagged Tauri payloads and CSS fallback activation.
- Rust architecture and unit tests cover registration, role mapping, macOS 26 Liquid Glass, and the macOS 13–15 vibrancy fallback.

## Success criteria

- The toolbar reads as one continuous Apple-style floating control bar, not four old pills.
- Exactly one inset selection bubble identifies the active tool.
- AI remains part of the unified bar while its chat field opens separately above it.
- Menus, shortcuts, tool selection, and hover behavior continue to work.
- macOS 26 uses native Liquid Glass; macOS 13–15 and non-macOS targets fail safely to the unified fallback.
