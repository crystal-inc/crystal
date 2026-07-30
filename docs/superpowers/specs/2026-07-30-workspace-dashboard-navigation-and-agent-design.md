# Workspace Dashboard Navigation and Agent Design

## Goal

Bring the dashboard navigation, titlebar, AI history, and Agent composer to the
same product-wide shell language already established by the editor.

The change must:

- reuse the editor's shared titlebar controls instead of copying them;
- move dashboard page identity into the global titlebar;
- organize the dashboard sidebar around the current profile and team;
- present AI history as project-grouped and standalone conversations;
- make the Agent composer capable of choosing its working context;
- preserve the existing dashboard right-panel reflow behavior;
- preserve the editor's right-panel overlay behavior;
- give both right panels the same visible viewport gap by default.

This is a final architecture, not a compatibility migration. No old dashboard
header implementation, duplicate controls, aliases, or transitional wrappers
remain after the change.

## Shell Composition

### Shared titlebar controls

`AppShell.TitlebarControls` remains the one visual and interaction
implementation for:

- left-panel collapse;
- backward navigation;
- forward navigation.

Both editor and dashboard inject host-backed `back` and `forward` actions from
`useNavigation()`.

When the left panel is expanded, the control cluster is composed inside its
titlebar band. When the left panel is collapsed, the same component is composed
as a fixed cluster over the shell. Dashboard code must not own a separate pair
of arrow buttons.

### Dashboard title

The dashboard's main `AppShell.TopBar` owns the current route title at the same
location where the editor renders the current workspace name:

- `Agent`;
- `Recent`;
- `Drafts`;
- `Projects`;
- the actual project name for a project detail route.

The title is the page's single `h1`. Collection and Agent page bodies no longer
render their own header title. Loading, missing, and error project states use
`Project` until a concrete project name is available.

The topbar derives its title directly from the typed route. A project title may
read the existing catalog query; TanStack Query deduplicates this data access.
Pages do not register their title through effects, portals, or mutable context.

### Different right-panel layout semantics

The existing explicit compositions remain:

- dashboard: `AppShell.RightPanel.Track`, nested in the shared work surface,
  consumes width and causes page content to reflow;
- editor: `AppShell.RightPanel.Overlay`, positioned above the canvas, does not
  consume canvas layout width.

The difference is expressed by these separate composition primitives, not a
boolean mode prop.

## Right Panel Geometry

The visible right and bottom gap is a product-wide viewport contract:

```ts
RIGHT_PANEL_OFFSET = 12;
```

The editor overlay is positioned in viewport coordinates and therefore uses
this value directly.

The dashboard track lives inside `WorkSurfaceFrame`. That inner surface already
ends `WORK_SURFACE_GUTTER` pixels before the viewport edge, so the nested panel
must use the derived local inset:

```ts
RIGHT_TRACK_PANEL_OFFSET =
  RIGHT_PANEL_OFFSET - WORK_SURFACE_GUTTER;
```

With the current metrics this is `12 - 6 = 6px`, producing the same visible
`12px` viewport gap as the editor. The relationship is guarded so the derived
offset cannot become negative.

AppShell owns this coordinate conversion. Dashboard feature code does not
repeat the formula or pass a hand-authored offset. A shared track-panel
controller or equivalent AppShell primitive supplies:

- right side;
- default width;
- local track offset;
- top offset;
- opaque surface treatment;
- shared resize defaults.

The reserved track width is the panel width plus the same local offset. The
panel's bottom and right inset both use the derived local value. Top geometry
continues to use the shared bar metrics.

The dashboard collapse control is nested in that same work-surface coordinate
space. `AppShell.RightPanel.TrackControls` applies the same derived local right
inset, while the editor's viewport-positioned
`AppShell.RightPanel.Controls` continues to use `RIGHT_PANEL_OFFSET` directly.
Consequently the control and panel edges align at the same viewport coordinate
in both compositions. Dashboard feature code does not pass either raw right
inset.

`AppShell.PanelToggle` is also the sole owner of the collapse control's visual
states. Expanded right panels use the shared surface fill and elevation;
collapsed panels use the shared control fill without elevation. Both states
share the same hover, focus, icon color, radius, and transition treatment.
Editor and dashboard call sites provide labels only and cannot override the
toggle's class or inline style.

Both editor and dashboard compose the same
`AppShell.RightPanel.Surface`. The surface is the AppShell-owned adapter around
the UI kit's opaque `FloatingContainer` and is the sole owner of:

- the floating background;
- `RIGHT_PANEL_MODULE_RADIUS`;
- clipping;
- the default `var(--floating-shadow)` elevation.

`--floating-shadow` continues to resolve to the global
`--app-surface-shadow`; feature code does not name either token.

Neither feature supplies a shadow value, adds an extra elevation wrapper, or
overrides the shared surface treatment. The layout primitive differs
(`AppShell.RightPanel.Overlay` versus `AppShell.RightPanel.Track`), but the
visible panel surface, radius, and shadow contract do not.

The migration removes the competing surface implementations:

- editor `InspectorContent` no longer wraps itself in `Panel.Stack` plus a
  feature-owned `FloatingContainer`;
- dashboard no longer uses floating `Panel.Root`;
- `Panel.Stack` is deleted;
- `Panel.Root` is replaced by a focused `Panel.Docked` primitive for the left
  panels, so it no longer carries unused floating/glass variants;
- the unused `ownGlass` controller/context field is deleted.

No compatibility aliases preserve `Panel.Root`, `Panel.Stack`, or the
`ownGlass` option. The final shared panel model contains state/resize mechanics
and a docked panel; AppShell owns right-panel positioning and surface
composition.

DOM tests verify the metric relationship and structural ownership. Exact
viewport geometry is verified with Playwright MCP.

## Sidebar Information Architecture

The expanded dashboard sidebar contains:

1. the shared titlebar control cluster;
2. a current-profile row;
3. personal navigation:
   - Recent;
   - Agent;
   - Plugins;
4. current team heading;
5. team navigation:
   - Drafts;
   - Projects;
   - Sources.

`Recent`, `Agent`, `Drafts`, and `Projects` use the existing typed routes.
Project detail routes mark `Projects` active.

`Plugins` and `Sources` are visibly unavailable and use no route. They are not
anchors, do not mutate browser history, and expose disabled semantics.

No authenticated profile model exists yet. The profile row is a presentational
local placeholder named `Default`; it does not add a fake identity field to the
workspace catalog. The team heading continues to use the real current-team
query and renders the stored name with the UI suffix, currently
`Default's Team`.

Existing loading, error, and retry behavior for the team remains available
without breaking the rest of the sidebar navigation.

## AI History

`AiHistoryPanel` becomes a composed navigation view with two sections:

### Projects

- two static project groups provide the temporary UI fixture;
- the first project contains one conversation and the second contains two;
- each project group uses a folder icon and project name;
- one temporary conversation may be visually selected;
- no pull-request or branch icons are rendered.

### Chats

- exactly two standalone conversation titles are static until a chat store
  exists;
- rows use a chat icon;
- all rows are UI-only in this iteration.

The temporary fixture remains separate from the presentational list. This
creates a clean replacement boundary for a future local/server chat-history
repository without coupling the panel markup to TanStack Query or the workspace
catalog.

## Agent Composer

The Agent page remains UI-only but stops presenting itself as design-only.

Its centered content contains:

- a general heading such as `What can I help you with?`;
- a compound `AgentComposer`;
- three app-wide suggestion cards.

### Compound API

The feature-local compound component is composed from explicit parts:

```tsx
<AgentComposer.Root>
  <AgentComposer.ContextBar />
  <AgentComposer.Input />
  <AgentComposer.Actions />
</AgentComposer.Root>
```

The component does not accumulate props such as `showSources`,
`showProjectPicker`, or `compact`. Composition determines which pieces appear.

### Context bar

The raised context bar visually sits behind the main composer and provides:

- a destination selector containing `Drafts` and real catalog projects;
- a source selector containing temporary static source choices.

Selections are local UI state only. They do not create, move, or persist a
workspace and make no network request.

### Input and actions

- placeholder: `Ask Glaze…`;
- local prompt draft;
- add action;
- static Auto-approve affordance;
- model label and chevron, without a lightning icon;
- attachment affordance;
- disabled submit action because no agent execution exists.

Suggestion cards cover the broader application:

- start a workspace or project;
- organize sources and project context;
- research a topic and turn it into work.

Selecting a suggestion only copies its prompt into the local textarea.

## Icons and Tokens

All icons come from `@repo/ui-kit/icons`. If a suitable Hugeicons glyph exists
but is not exported yet, the UI kit may expose it through the existing icon
factory. Feature code does not import Hugeicons directly and does not add
one-off SVG copies.

All spacing, typography, backgrounds, radii, shadows, and hover states use the
existing AppShell and design-system metrics/tokens. Reference screenshots guide
composition only; they do not introduce isolated pixel values or recolor
existing components.

## Data Boundaries

Use existing local data where it exists:

- current team;
- projects;
- typed dashboard routing.

Use static data only where there is no implemented domain:

- profile presentation;
- chat conversation history;
- sources;
- model and approval labels.

No chat backend, cloud synchronization, plugin screen, Sources screen, or
server API is introduced.

## Accessibility

- every dashboard route exposes exactly one `h1` in the titlebar;
- navigation links use `aria-current="page"` for the active route;
- unavailable sidebar destinations expose disabled semantics and are not links;
- titlebar controls keep their existing accessible names;
- project and standalone chat groups are named lists;
- composer controls use native buttons, labels, and select semantics;
- disabled submit accurately communicates that execution is unavailable.

## Testing

Tests follow behavior boundaries rather than current styling.

DOM tests cover:

- both editor and dashboard composing the same titlebar-controls primitive;
- dashboard route title and one-`h1` ownership;
- sidebar ordering, active navigation, disabled placeholders, and team states;
- exact static AI-history rendering with two project groups in a 1+2 chat
  layout, two standalone chats, and no workspace-catalog dependency;
- Agent selector options, local selections, suggestion-to-input behavior, and
  lack of persistence/network/catalog mutations;
- shared right-panel offset derivation, correct AppShell controller defaults,
  normalized nested control placement, and one shared right-panel surface
  owner with no feature-local shadow;
- removal of `Panel.Root`, `Panel.Stack`, and `ownGlass`, with both real right
  panels composing `AppShell.RightPanel.Surface`.

DOM tests do not assert Tailwind class names, shadows, radii, individual pixel
positions, or screenshot-specific layout.

Playwright MCP verifies:

- arrows match the editor controls;
- page title occupies the editor workspace-name position;
- sidebar hierarchy and collapse behavior;
- dashboard content reflows around AI history;
- editor canvas remains under an overlay inspector;
- dashboard and editor panels have equal visible right and bottom gaps;
- expanded and collapsed panel toggles have equal computed fill, icon color,
  hover/focus treatment, radius, and shadow behavior in editor and dashboard;
- the Agent composer and history panel match the approved composition at
  desktop and narrow widths.
