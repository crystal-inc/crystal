# Workspace Dashboard Design

**Date:** 2026-07-28  
**Status:** Approved for implementation planning

## Context

Glaze currently opens on a standalone Workspace picker. The editor already has a mature desktop shell: a docked left sidebar, a top bar, a floating right inspector with collapse controls, shared geometry metrics, persistent panel widths, and a full-window renderer surface under opaque shell chrome.

The new product home replaces the picker with a workspace dashboard containing Agent, Recent, Drafts, Projects, and Project detail screens. This dashboard must reuse the existing editor shell and local Workspace persistence where they are genuinely reusable, while refactoring their ownership so the resulting code looks as if both dashboard and editor had been planned together from day zero.

This is not a data migration project. Existing local Workspace index records and document databases may remain untouched. New records use the new catalog model.

## Goals

- Introduce a reusable product-level application shell shared by dashboard screens and the editor.
- Preserve the editor's current geometry and renderer behavior.
- Make Agent the default product route.
- Implement functional local Recent, Drafts, Projects, and Project detail screens.
- Keep Agent and the AI history panel UI-only for now.
- Model Team, Project, Workspace placement, and per-user Recents in a way that can later be backed by a server.
- Reuse the current WorkspaceDoc, Y.Doc/IndexedDB persistence, import handoff, thumbnails, ordering, and host navigation.
- Use explicit compound component composition rather than boolean-driven component modes.
- Keep locally generated IDs stable when a future server is introduced.

## Non-goals

- Authentication, invitations, memberships, permissions, or billing.
- A server implementation or local-to-server synchronization.
- Team creation, switching, or rename UI.
- AI conversations, prompt submission, or agent execution.
- Migrating or surfacing legacy WorkspaceIndex records.
- A Trash screen, although new records use recoverable trash metadata.
- Finalizing the advanced animated Workspace stack inside Project cards.
- Moving the marketing site or product app between Vite and Next.js.

## Product Vocabulary and Hierarchy

Glaze uses the following names consistently in code and UI:

```text
Team
├── Drafts
│   └── Workspace
└── Projects
    └── Project
        └── Workspace
            └── Pages
```

- **Workspace** is Glaze's equivalent of a Figma file. It remains named Workspace because it owns Pages.
- **Project** groups related Workspaces.
- **Drafts** is a private placement inside a Team, not a Workspace status.
- **Recent** is a per-user projection of Workspace visits, not a storage location.

The local product creates one Team. Its stored base name is `Default`; presentation code formats it as `Default's Team`. The suffix is not persisted.

## Routes and Navigation

The existing typed router and `ClientHost.navigation` remain the navigation boundary for both web and native hosts.

| Path | Screen | Behavior |
| --- | --- | --- |
| `/` | Agent | Default product screen |
| `/recent` | Recent | All non-trashed Workspaces visited by the current user |
| `/drafts` | Drafts | Current user's private Draft Workspaces |
| `/projects` | Projects | Projects belonging to the current Team |
| `/projects/:projectId` | Project | Workspaces located in the selected Project |
| `/editor/:workspaceId` | Editor | Existing editor |

The left navigation contains Agent, Recent, Drafts, and Projects. Agent is selected on `/`.

## Shared Application Shell

### Ownership

Reusable shell and panel primitives move from editor feature ownership into:

```text
packages/client/product/src/shared/app-shell/
packages/client/product/src/shared/panel/
```

Editor-specific canvas chrome, zoom controls, Properties content, and navigation content remain in the editor feature. Dashboard navigation, AI history content, and collection pages remain in dashboard features.

### Compound API

The shared shell exposes composable structural pieces:

```tsx
<AppShell.Provider state={state} actions={actions} meta={meta}>
  <AppShell.Frame>
    <AppShell.LeftPanel>...</AppShell.LeftPanel>
    <AppShell.TopBar>...</AppShell.TopBar>
    <AppShell.Main>...</AppShell.Main>
    <AppShell.RightControls>...</AppShell.RightControls>
    <AppShell.RightPanel>...</AppShell.RightPanel>
  </AppShell.Frame>
</AppShell.Provider>
```

The Provider contract follows `state`, `actions`, and `meta`. Presentation components do not know whether state comes from a reducer, persistent local storage, or another implementation.

The API must not add flags such as `isEditor`, `pushContent`, `overlayRight`, or `showZoom`. Two explicit compositions define the spatial behavior.

### WorkspaceAppShell

- The left panel occupies layout space.
- The right AI history panel looks floating but occupies a dedicated right track.
- When the right panel opens, Main shrinks and its children recenter in the remaining space.
- When the panel closes, Main expands and its children recenter again.
- RightControls contains the shared right-panel collapse toggle.
- Left and right panel collapse preferences use dashboard-specific persistence keys.

### PrimaryEditorShell

- The inspector remains an overlay above the canvas and does not reserve layout space.
- RightControls composes the shared inspector toggle and the editor-only zoom control.
- The editor retains its current offsets, dimensions, spacing, radii, resizing, and visibility rules.
- Editor collapse preferences remain separate from dashboard preferences.

### Full-window Canvas Invariant

The latest editor renders one full-window canvas layer below the shell. Opaque panels and CanvasShellFrame paint the visible inset over that surface. The AppShell refactor must preserve:

- the full-window canvas origin,
- `pointer-events-none` on the transparent editor scaffold,
- `pointer-events-auto` on interactive chrome,
- CanvasShellFrame's visible-rect measurement,
- native Metal and web renderer alignment during resize,
- current canvas fit/zoom calculations.

The shared shell must not turn the renderer back into a DOM child sized between panels.

### Metrics

Base shell metrics have one shared source: titlebar height, control height, panel offsets, panel widths, gutters, and shared radii. Editor canvas-specific metrics may extend the base metrics.

Current editor values remain the visual baseline, including:

- titlebar height: 42 px,
- canvas gutter: 6 px,
- right control top: titlebar plus gutter,
- right control height: 30 px,
- inspector top: controls plus gutter,
- inspector width: 264 px,
- inspector right offset: 12 px,
- inspector module radius: 10 px.

Existing UI components and spacing tokens are reused. The reference images guide layout, not restyling.

## Collection Components

Recent and Drafts are explicit page compositions over the same Workspace collection primitives:

```tsx
<CollectionPage.Frame>
  <CollectionPage.Header>...</CollectionPage.Header>
  <CollectionPage.Toolbar>...</CollectionPage.Toolbar>
  <CollectionPage.Content>
    <WorkspaceGrid>...</WorkspaceGrid>
  </CollectionPage.Content>
  <CollectionPage.Empty>...</CollectionPage.Empty>
</CollectionPage.Frame>
```

Shared collection pieces:

- `CollectionPage`
- `WorkspaceGrid`
- `WorkspaceCard`
- `ProjectGrid`
- `ProjectCard`
- loading skeletons
- empty and error states

Pages remain explicit. There is no `mode="recent|drafts|projects"` component with internal branches.

Existing primitives are reused where appropriate:

- ContextMenu and Dialog primitives,
- ConfirmDialog,
- import warning presentation,
- Workspace gradient preview and thumbnails,
- existing buttons, icons, type scale, spacing, and focus styles.

An existing specialized menu is reused only when its complete action contract matches. Components are not forced into reuse merely because their labels are similar.

## Screen Designs

### Agent

- Default route.
- Main area contains the centered Agent composer and example prompt cards.
- Centering uses the available Main area after both side tracks are accounted for.
- Composer, examples, and AI history are UI-only.
- No prompt mutation or fake persistence is introduced.

### AI History Panel

- Present on Agent, Recent, Drafts, Projects, and Project screens.
- Uses the shared floating panel surface, offsets, collapse toggle, and spacing.
- Occupies a right layout track on dashboard screens.
- Contains static or fixture UI only in this scope.

### Recent

- Displays only Workspace cards, never Project containers.
- Includes Draft and Project Workspaces for the current user and Team.
- Sorts by the current user's `lastOpenedAt`, descending.
- Provides `Show in project` for Project Workspaces.
- Has no create action because its destination would be ambiguous.

### Drafts

- Uses the same WorkspaceGrid and WorkspaceCard as Recent.
- Filters to Draft placement owned by the current user.
- Provides Create Workspace, Import `.fig`, and Import from web.
- A created Workspace is immediately named `Untitled` and opened in the editor.

### Projects

- Displays Project cards in a grid.
- Creates a Project through a name dialog; Projects are initially empty.
- A Project card visually contains a static compressed stack derived from all of
  its non-trashed Workspaces; the data is not arbitrarily limited to three.
- Clicking anywhere on the current Project card opens the Project.
- Individual Workspace previews are not interactive in this delivery. Direct
  Workspace selection from the stack belongs to the separately designed
  advanced interaction.

The advanced stack interaction is deferred to its own future design and
implementation plan. Its current behavioral direction is:

- no arbitrary limit on accessible Workspaces,
- resting state is a compact overlapping stack,
- activating one Workspace reveals it,
- its immediate neighbors move enough to remain visible and clickable,
- keyboard focus provides equivalent access,
- Reduced Motion keeps the state change readable without spatial animation.

No carousel dependency is selected in this scope. The existing Motion dependency
may later animate the coordinated layout once the interaction is separately
designed. None of these advanced behaviors are acceptance criteria for the
current dashboard delivery.

### Project

- Uses the same CollectionPage composition, WorkspaceGrid, WorkspaceCard,
  toolbar structure, loading/error presentation, and empty-state layout as
  Recent and Drafts. It is not a separately designed collection screen.
- Its only collection-level differences are the Projects / Project breadcrumb,
  the `projectId` query, and the available create/import actions.
- Create Workspace and both existing import paths target the open Project.

### Workspace Card Actions

Every WorkspaceCard has one primary action: opening the editor. Secondary
actions are available from both an overflow button (visible on hover or focus)
and the shared ContextMenu. Activating a secondary control must stop the card's
open navigation.

The menu contains:

- **Rename** — opens a small dialog with the current name selected. Save trims
  surrounding whitespace and requires a non-empty value. Duplicate names are
  allowed. Success keeps the current route and updates every matching card and
  editor title through the shared catalog query.
- **Move to…** — opens a destination dialog listing the current user's Drafts
  and every non-trashed Project in the current Team. The current location is
  omitted. The action is disabled when no alternative destination exists.
  Selecting a destination and confirming performs one placement mutation.
- **Move to trash** — opens ConfirmDialog with the Workspace name and explains
  that the item will disappear from normal collections. Confirming sets
  `trashedAt`; it does not delete WorkspaceDoc or its IndexedDB database.
- **Show in project** — appears only on Recent for a Project Workspace and
  navigates to its Project page.

Post-action behavior is deterministic:

- Rename never changes the route.
- Move keeps the current route. The card disappears when it no longer matches
  Drafts or the open Project query; it remains in Recent with updated location
  metadata.
- Trash keeps the current route and removes the card from the current normal
  collection.
- If a mutation empties a collection, its empty state replaces the grid.
- Success and failure use the existing toast host. Failed mutations leave the
  previous visible query data in place.
- These dashboard actions do not add Workspace trash controls to the editor in
  this delivery.

## Domain Model

IDs are branded at the domain boundary even though their wire representation is a string.

```ts
interface Team {
  id: TeamId;
  name: string;
  createdBy: UserId;
  createdAt: number;
  updatedAt: number;
}

interface Project {
  id: ProjectId;
  teamId: TeamId;
  name: string;
  sortKey: string;
  createdBy: UserId;
  updatedBy: UserId;
  createdAt: number;
  updatedAt: number;
  trashedAt: number | null;
}

interface Workspace {
  id: WorkspaceId;
  name: string;
  location: WorkspaceLocation;
  sortKey: string;
  thumbnail: ThumbnailReference | null;
  createdBy: UserId;
  updatedBy: UserId;
  createdAt: number;
  updatedAt: number;
  trashedAt: number | null;
}

type WorkspaceLocation =
  | {
      kind: 'draft';
      teamId: TeamId;
      ownerId: UserId;
    }
  | {
      kind: 'project';
      teamId: TeamId;
      projectId: ProjectId;
    };

interface WorkspaceVisit {
  workspaceId: WorkspaceId;
  userId: UserId;
  lastOpenedAt: number;
}
```

### Invariants

- Draft placement always includes an owner.
- Project placement always references a Project in the same Team.
- Moving a Workspace to a Project replaces Draft ownership with Project placement.
- Moving a Workspace to Drafts assigns the current user as owner.
- Trashed entities are excluded from normal collection queries.
- Recent timestamps belong to WorkspaceVisit, not Workspace.
- WorkspaceVisit is uniquely identified by the composite key
  `(userId, workspaceId)` and is updated through an upsert; it has no standalone
  generated entity ID.
- Project preview content is derived from its Workspaces; it is not persisted separately.
- Workspace content and Pages remain in WorkspaceDoc, not the catalog.

### Server Shape

A future server can normalize the model into:

```text
teams
team_memberships
projects
workspaces
workspace_visits
```

Memberships, permissions, and server audit concerns are not simulated locally. AI conversations form a separate future domain.

## IDs and Future Synchronization

Web and native already install Nano ID through:

```ts
setIdGenerator(() => nanoid());
```

All new Team, Project, Workspace, queued-mutation, and catalog IDs use the
existing `generateId()` seam. WorkspaceVisit uses its composite key rather than
an entity ID. Current direct `crypto.randomUUID()` calls in Workspace
creation/import orchestration are refactored to use this seam.

Synchronization rules:

- the client-generated entity ID is canonical,
- a future server accepts the same public ID,
- no `localId`/`remoteId` pair is introduced,
- future queued mutations receive their own Nano ID for idempotency,
- mapping the anonymous local principal to an authenticated user is a future sync concern,
- actor mapping must not rewrite Workspace or Project IDs.

Document-internal IDs and existing CRDT/version protocols remain owned by their current packages.

## WorkspaceCatalog Boundary

UI and routing depend on a product domain port, not IndexedDB or Yjs:

```ts
interface WorkspaceCatalog {
  getCurrentTeam(): Promise<Team>;
  listProjects(teamId: TeamId): Promise<readonly Project[]>;
  listWorkspaces(query: WorkspaceQuery): Promise<readonly WorkspaceSummary[]>;

  createProject(input: CreateProjectInput): Promise<Project>;
  createWorkspace(input: CreateWorkspaceInput): Promise<WorkspaceSummary>;
  renameWorkspace(id: WorkspaceId, name: string): Promise<void>;
  moveWorkspace(id: WorkspaceId, location: WorkspaceLocation): Promise<void>;
  trashWorkspace(id: WorkspaceId): Promise<void>;

  recordVisit(workspaceId: WorkspaceId, userId: UserId): Promise<void>;
  subscribe(listener: () => void): () => void;
}
```

The exact method grouping may be split into focused read/write ports during implementation planning, but UI must consume one stable feature boundary.

### Local Adapter

The local implementation reuses:

- Y.Doc and IndexedDB persistence,
- ref-counted pooling,
- cross-tab subscriptions,
- fractional sort indices,
- thumbnails,
- current WorkspaceDoc database naming and lifecycle.

WorkspaceIndex is refactored into the new catalog model and uses a new catalog database name. Existing index data and old Workspace document databases are not migrated or deleted.

The adapter initializes:

- one local user identity generated once and persisted in the catalog root so
  Draft ownership and Recent history remain stable across app restarts,
- one Team with stored name `Default`.

### Query Layer

TanStack Query is the common read/mutation layer for both local and future remote adapters.

- Local adapter subscription invalidates relevant query keys after catalog mutations.
- A future server adapter can invalidate through server responses or realtime events.
- Components do not branch on free/local versus paid/remote mode.
- The composition root selects the adapter.

## Operation Flows

### Create Draft Workspace

1. Generate a Workspace ID through `generateId()`.
2. Add an `Untitled` catalog entry in Draft placement.
3. Navigate to the editor.
4. Existing lazy editor bootstrap creates/opens WorkspaceDoc.
5. Record the visit after successful bootstrap.

### Create Workspace in Project

The flow matches Draft creation, but placement contains the current Team and Project IDs.

### Import

The current import handoff remains intact:

1. Generate the Workspace ID through `generateId()`.
2. Open and populate WorkspaceDoc.
3. On population failure, destroy the incomplete document and create no catalog entry.
4. On success, register the catalog entry in the requested Draft or Project placement.
5. Hold and claim the pooled document during editor navigation as today.

### Move

- Validate the destination Project exists, is not trashed, and belongs to the same Team.
- Replace the Workspace placement without changing Workspace ID or document storage.
- Keep the current editor route valid.

### Trash

- Set `trashedAt`.
- Remove the Workspace from normal queries.
- Keep WorkspaceDoc and its IndexedDB database.
- A future Trash screen can restore or permanently remove it.

### Open

- Open the existing WorkspaceDoc.
- On successful bootstrap, record/update the current user's WorkspaceVisit.
- Recent updates without mutating global Workspace metadata.

## Error, Loading, and Empty States

- Every collection has an explicit loading skeleton.
- Read failures show a retryable error state.
- Empty Recent, Drafts, Projects, and Project screens have distinct copy and actions.
- Mutations preserve the previous visible state when they fail and surface errors through the existing toast host.
- Import warnings retain the current acknowledgement gate.
- Invalid or trashed Project routes show a not-found state with navigation back to Projects.
- Editor bootstrap failure continues to provide navigation back to the product home.

## Testing Strategy

### Domain and Adapter

- A reusable WorkspaceCatalog contract suite runs against the local adapter and later against the remote adapter.
- Unit tests cover Draft ownership, Project/Team placement, move validation, trash filtering, and per-user Recent ordering.
- Property-based tests are appropriate for ordering, serialization, and location transitions.
- ID tests verify all new entity creation uses the injected `generateId()` seam.

### UI and Routing

- Route parsing and serialization tests cover every dashboard path.
- DOM tests cover create, rename, move, trash, retry, empty, and loading states.
- Recent and Drafts tests prove they reuse presentation while receiving different query results.
- Project detail tests prove imports and new Workspaces receive Project placement.
- Keyboard tests cover navigation, card actions, dialogs, and panel toggles.

### Shell Regression

- Dashboard visual tests cover left/right panels open and collapsed and verify Main recenters in available space.
- Editor tests prove the inspector remains an overlay.
- Zoom controls remain editor-only.
- Existing panel spacing and metrics remain unchanged.
- Native and web tests preserve the full-window renderer, visible-rect reporting, pointer-event behavior, and resize geometry.

### Imports

- Existing `.fig` and web-import handoff tests remain passing.
- New tests verify successful imports register the correct placement and failures register nothing.

## Implementation Order

1. Extract shared Panel and AppShell primitives while keeping the editor visually and behaviorally unchanged.
2. Introduce the catalog domain, local adapter, query integration, and adapter contract tests.
3. Integrate catalog visits and IDs with editor bootstrap and existing import flows.
4. Add dashboard routing and WorkspaceAppShell.
5. Add Agent and shared AI history UI.
6. Add Workspace collection primitives, Recent, and Drafts.
7. Add Projects and Project detail.
8. Add create, rename, move, import, and trash flows.
9. Verify web/native shell and renderer regressions.

The advanced Project card stack interaction is a separate follow-up spec and
plan after this dashboard delivery. It is not Task 10 of the current
implementation plan.

## Acceptance Criteria

- `/` opens Agent.
- Dashboard pages share one WorkspaceAppShell and AI history panel.
- Opening or closing AI history changes the available Main width and recenters its content.
- Editor inspector geometry and overlay behavior do not change.
- Recent shows only Workspaces from Drafts and Projects, ordered per user.
- Drafts shows only the current user's private Draft Workspaces.
- Projects can be created locally and contain Workspaces.
- Opening a Project renders the same collection UI as Recent and Drafts, with
  only its breadcrumb, filtered data, and create/import actions changed.
- Project cards render a static compressed preview derived from all of their
  non-trashed Workspaces, and clicking the card opens the Project.
- New and imported Workspaces enter the correct placement and open in the existing editor.
- Rename, Move to, Move to trash, and Show in project follow the specified
  action surfaces, destination rules, confirmations, and post-action behavior.
- Workspace IDs are generated through the Nano ID-backed `generateId()` seam.
- Legacy local records are not migrated or deleted.
- UI has no knowledge of IndexedDB/Yjs and does not branch on local versus future server storage.
- Agent and AI history remain UI-only.
