# UI Compound Components

Shared compound component families for the editor. They provide structural UI
containers and install editor runtime hooks without owning domain state.

## Families

### Agent chat (`ui/agent-chat/`)

An agent session's event stream. The view model supplies wording and the provider supplies actions; these components arrange and display them.

| Component                 | Use when                                                    |
| ------------------------- | ----------------------------------------------------------- |
| `AgentChat.Provider`      | Supply `{ state, actions, meta }` and a look image renderer |
| `AgentChat.Timeline`      | Display turns with newest content kept in view              |
| `AgentChat.Turn`          | Display a user's request, items, outcome, and actions       |
| `AgentChat.ToolCard`      | Display a collapsible tool step and changed layer selection |
| `AgentChat.LookThumbnail` | Show a look render or loading placeholder                   |
| `AgentChat.TurnActions`   | Show available actions for a turn                           |
| `AgentChat.Composer`      | Display notices, prompt, and model picker                   |

### Editor (`ui/editor/`)

Editor runtime and canvas/content structure. `AppShell` owns viewport shell
chrome and panel positioning.

| Component         | Use when                                               |
| ----------------- | ------------------------------------------------------ |
| `Editor.Provider` | Wrap the editor: installs workspace and keyboard hooks |
| `Editor.Content`  | Main area: flex row for panels + canvas                |
| `Editor.Canvas`   | Render-core canvas mount point                         |

### Toolbar (`ui/toolbar/`)

Tool button layout with orientation, grouping, and dropdown menus.

| Component               | Use when                                                         |
| ----------------------- | ---------------------------------------------------------------- |
| `Toolbar.Provider`      | Wrap toolbar: sets orientation (horizontal/vertical) and variant |
| `Toolbar.Bar`           | Glass pill container for buttons (uses `Pill` from ui-kit)       |
| `Toolbar.Group`         | Inline flex cluster of buttons                                   |
| `Toolbar.Button`        | Icon button: renders as dropdown item when inside `Menu.Items`   |
| `Toolbar.TextButton`    | Action that says what it does in words (Play, Show in editor)    |
| `Toolbar.Separator`     | Orientation-aware visual divider                                 |
| `Toolbar.Menu`          | Split button with click + long-press dropdown                    |
| `Toolbar.Menu.Trigger`  | Slot for the icon shown in toolbar                               |
| `Toolbar.Menu.Items`    | Slot for dropdown items (Button children render as rows here)    |
| `Toolbar.ShortcutBadge` | Keyboard shortcut display (⌘, ⇧, etc.)                           |

### Panel (`shared/panel/`)

Generic collapsible/resizable panel container.

| Component            | Use when                                                                                                             |
| -------------------- | -------------------------------------------------------------------------------------------------------------------- |
| `Panel.Provider`     | Inject a panel controller's state, actions, and metadata                                                             |
| `usePanelController` | Own width, collapse, clamping, and optional persistence                                                              |
| `Panel.Docked`       | Docked aside container: hides when collapsed. AppShell owns right-panel positioning and its shared floating surface. |
| `Panel.Content`      | Inset, clipped flex frame for panel content                                                                          |
| `Panel.Header`       | Title + action slot                                                                                                  |
| `Panel.Body`         | Scrollable content area                                                                                              |

### Layers (`ui/layers/`)

Hierarchical layer tree with drag-and-drop.

| Component         | Use when                                                |
| ----------------- | ------------------------------------------------------- |
| `Layers.Provider` | Wrap layers section: manages collapse state             |
| `Layers.Tree`     | Flat list rendered from DFS traversal with drag support |
| `Layers.Row`      | Single layer: icon, name, selection, visibility         |
| `Layers.DragRow`  | Draggable row wrapper with drop indicators              |
| `Layers.Pages`    | Page list with active indicator                         |

### Properties (`ui/properties/`)

Layout components for property sections. No context: pure structural primitives.

| Component            | Use when                                     |
| -------------------- | -------------------------------------------- |
| `Properties.Section` | Collapsible section with label + action slot |
| `Properties.Grid`    | 2/3 column grid for inputs                   |
| `Properties.Stack`   | Vertical stack with configurable gap         |
| `Properties.Row`     | Label + content horizontal layout            |
| `Properties.Divider` | Section separator                            |

## Shared Tools (`ui/toolbar/tools/`)

Reusable tool button components. Each wires a `useTool()` hook to `Toolbar.Button`. Same icons and behavior across all templates.

`MoveTool`, `HandTool`, `FrameTool`, `SliceTool`, `RectangleTool`, `EllipseTool`, `LineTool`, `ArrowTool`, `ImageTool`, `PenTool`, `TextTool`, `CommentTool`, `ComponentsTool`

## Shared Triggers (`ui/toolbar/triggers/`)

Menu trigger icons showing the active sub-tool for a tool group. Shared across templates.

`MoveMenuTrigger`, `FrameMenuTrigger`, `ShapeMenuTrigger`

## Shared Property Sections (`ui/properties/sections/`)

Each section wires a property hook to Properties layout. Same inputs across all templates.

`AlignDistributeInputs`, `TransformInputs`, `FillInputs`, `StrokeInputs`, `StrokeEndpointInputs`, `TextInputs`, `EffectsInputs`, `AppearanceInputs`, `ImageInputs`, `NodeNameInput`, `FramePresetsPanel`

## Core Hooks (`core/hooks/`)

Wrap Zustand stores. Components use these instead of importing stores directly.

| Hook                      | Wraps                                                            |
| ------------------------- | ---------------------------------------------------------------- |
| `useTool()`               | tool store: activeTool, setTool, setSubTool                      |
| `useToolShortcuts()`      | registers global keyboard shortcuts                              |
| `useSelection()`          | selection store: selectedIds, hoveredId, select                  |
| `useSceneActions()`       | scene actions only: getNode, updateNode, addNode (no re-renders) |
| `useSceneWithStructure()` | actions + re-renders on add/remove/reparent                      |
| `useViewport()`           | viewport store: x, y, scale                                      |
| `useTheme()`              | theme store: theme, background                                   |

## Pattern

Every compound with context follows:

```tsx
// 1. Context with { state, actions, meta } shape, null default
const XContext = createContext<XContextValue | null>(null)

// 2. Guarded hook: throws if used outside Provider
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
