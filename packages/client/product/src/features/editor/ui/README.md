# UI Compound Components

Shared compound component families for the editor. Zero domain logic — purely structural UI containers with React Context.

## Families

### Editor (`ui/editor/`)

Shell layout for the entire editor viewport.

| Component | Use when |
|-----------|----------|
| `Editor.Provider` | Wrap entire editor — manages panel visibility |
| `Editor.Shell` | Root container — full viewport, flex column |
| `Editor.TopBar` | Horizontal bar slot at top |
| `Editor.Content` | Main area — flex row for panels + canvas |
| `Editor.Canvas` | Render-core canvas mount point |

### Toolbar (`ui/toolbar/`)

Tool button layout with orientation, grouping, and dropdown menus.

| Component | Use when |
|-----------|----------|
| `Toolbar.Provider` | Wrap toolbar — sets orientation (horizontal/vertical) and variant |
| `Toolbar.Bar` | Glass pill container for buttons (uses `Pill` from ui-kit) |
| `Toolbar.Group` | Inline flex cluster of buttons |
| `Toolbar.Button` | Icon button — renders as dropdown item when inside `Menu.Items` |
| `Toolbar.Separator` | Orientation-aware visual divider |
| `Toolbar.Menu` | Split button with click + long-press dropdown |
| `Toolbar.Menu.Trigger` | Slot for the icon shown in toolbar |
| `Toolbar.Menu.Items` | Slot for dropdown items (Button children render as rows here) |
| `Toolbar.ShortcutBadge` | Keyboard shortcut display (⌘, ⇧, etc.) |

### Panel (`shared/panel/`)

Generic collapsible/resizable panel container.

| Component | Use when |
|-----------|----------|
| `Panel.Provider` | Inject a panel controller's state, actions, and metadata |
| `usePanelController` | Own width, collapse, clamping, and optional persistence |
| `Panel.Root` | Docked aside container — hides when collapsed. A module floating over the canvas uses `FloatingContainer` (`@repo/ui-kit`) instead |
| `Panel.Header` | Title + action slot + collapse toggle |
| `Panel.Body` | Scrollable content area |
| `Panel.Tabs` | Tab strip switching between `Panel.Tab` children |
| `Panel.Tab` | Single tab slot with label |

### Layers (`ui/layers/`)

Hierarchical layer tree with drag-and-drop.

| Component | Use when |
|-----------|----------|
| `Layers.Provider` | Wrap layers section — manages collapse state |
| `Layers.Tree` | Flat list rendered from DFS traversal with drag support |
| `Layers.Row` | Single layer — icon, name, selection, visibility |
| `Layers.DragRow` | Draggable row wrapper with drop indicators |
| `Layers.Pages` | Page list with active indicator |

### Properties (`ui/properties/`)

Layout components for property sections. No context — pure structural primitives.

| Component | Use when |
|-----------|----------|
| `Properties.Section` | Collapsible section with label + action slot |
| `Properties.Grid` | 2/3 column grid for inputs |
| `Properties.Stack` | Vertical stack with configurable gap |
| `Properties.Row` | Label + content horizontal layout |
| `Properties.Divider` | Section separator |

## Shared Tools (`ui/toolbar/tools/`)

Reusable tool button components. Each wires a `useTool()` hook to `Toolbar.Button`. Same icons and behavior across all templates.

`MoveTool`, `HandTool`, `FrameTool`, `SliceTool`, `RectangleTool`, `EllipseTool`, `LineTool`, `ArrowTool`, `ImageTool`, `PenTool`, `TextTool`, `CommentTool`, `ComponentsTool`

## Shared Triggers (`ui/toolbar/triggers/`)

Menu trigger icons showing the active sub-tool for a tool group. Shared across templates.

`MoveMenuTrigger`, `FrameMenuTrigger`, `ShapeMenuTrigger`

## Shared Property Sections (`ui/properties/sections/`)

Each section wires a property hook to Properties layout. Same inputs across all templates.

`TransformInputs`, `FillInputs`, `StrokeInputs`, `TextInputs`, `CornerRadiusInputs`, `EffectsInputs`, `AppearanceInputs`, `ArrowheadInputs`, `ImageInputs`, `BackgroundInputs`, `NodeNameInput`, `FramePresetsGrid`, `AlignDistributeSection`

## Core Hooks (`core/hooks/`)

Wrap Zustand stores. Components use these instead of importing stores directly.

| Hook | Wraps |
|------|-------|
| `useTool()` | tool store — activeTool, setTool, setSubTool |
| `useToolShortcuts()` | registers global keyboard shortcuts |
| `useSelection()` | selection store — selectedIds, hoveredId, select |
| `useSceneActions()` | scene actions only — getNode, updateNode, addNode (no re-renders) |
| `useSceneWithStructure()` | actions + re-renders on add/remove/reparent |
| `useSceneWithVersion()` | actions + re-renders on every change (use sparingly) |
| `useViewport()` | viewport store — x, y, scale |
| `useTheme()` | theme store — theme, background |

## Pattern

Every compound with context follows:

```tsx
// 1. Context with { state, actions, meta } shape, null default
const XContext = createContext<XContextValue | null>(null)

// 2. Guarded hook — throws if used outside Provider
export function useXContext() {
  const ctx = use(XContext)
  if (!ctx) throw new Error('X.* must be used within <X.Provider>')
  return ctx
}

// 3. Provider separate from root DOM
export function XProvider({ children }) { ... }

// 4. Namespace export
export const X = { Provider, Root, ... } as const
```
