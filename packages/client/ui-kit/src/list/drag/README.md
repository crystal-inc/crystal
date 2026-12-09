# @repo/ui-kit/list/drag

Lightweight drag library for ordered lists (e.g. layer panels). Provides a framework-agnostic core (`DragManager`) and React bindings (`DragProvider` + `useDraggable`).

## Installation

Already part of `@repo/ui-kit`. Import from:

```ts
import { DragProvider, useDraggable } from '@repo/ui-kit/list/drag';
import type { DragStartEvent, DragEndEvent } from '@repo/ui-kit/list/drag';
```

## Quick start

```tsx
function LayerList() {
  return (
    <DragProvider
      getDragGroup={(sourceId) => getDescendantIds(sourceId)}
      onDragStart={({ sourceId }) => console.log('started', sourceId)}
      onDragEnd={({ sourceId, canceled }) => {
        if (!canceled) applyReorder(sourceId);
      }}
    >
      {items.map((item) => (
        <DraggableItem key={item.id} id={item.id} />
      ))}
    </DragProvider>
  );
}

function DraggableItem({ id }: { id: string }) {
  const { ref, isDragging, isGroupMember } = useDraggable(id);

  return (
    <div ref={ref} style={{ opacity: isDragging || isGroupMember ? 0.4 : 1 }}>
      {id}
    </div>
  );
}
```

## API

### `<DragProvider>`

Wraps the draggable area. Creates and manages a `DragManager` instance internally.

| Prop                 | Type                              | Description                                                                                                                  |
| -------------------- | --------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| `activationDistance` | `number`                          | Minimum px movement before drag activates. Default: `4`                                                                      |
| `getDragGroup`       | `(sourceId: string) => string[]`  | Returns additional IDs that move together with the source (e.g. children of a folder). The source itself is always included. |
| `onDragStart`        | `(event: DragStartEvent) => void` | Called once when drag activates (after threshold).                                                                           |
| `onDragEnd`          | `(event: DragEndEvent) => void`   | Called when drag finishes (pointer up or cancel).                                                                            |

### `useDraggable(id: string)`

Hook for making an element draggable. Returns:

| Field           | Type                                | Description                                                                        |
| --------------- | ----------------------------------- | ---------------------------------------------------------------------------------- |
| `ref`           | `(el: HTMLElement \| null) => void` | Callback ref — attach to the draggable element.                                    |
| `isDragging`    | `boolean`                           | `true` if this element is the drag source.                                         |
| `isGroupMember` | `boolean`                           | `true` if this element is part of the active drag group but is **not** the source. |

### `DragManager` (core)

Framework-agnostic class. Use directly if not using React.

```ts
const manager = new DragManager({
  activationDistance: 4,
  getDragGroup: (id) => [],
  onDragStart: (e) => {
    /* ... */
  },
  onDragMove: (e) => {
    /* ... */
  },
  onDragEnd: (e) => {
    /* ... */
  },
});

// Register elements
const cleanup = manager.register('item-1', element);

// When done
cleanup();
manager.destroy();
```

Note: `onDragMove` is only available on `DragManager` directly — `DragProvider` does not expose it (move tracking is typically handled externally via `pointermove` on `window`).

## Events

### `DragStartEvent`

```ts
{
  sourceId: string;      // ID of the dragged element
  groupIds: string[];    // sourceId + all group members
  initialX: number;      // clientX at drag start
  initialY: number;      // clientY at drag start
}
```

### `DragMoveEvent` (core only)

```ts
{
  sourceId: string;
  clientX: number;
  clientY: number;
}
```

### `DragEndEvent`

```ts
{
  sourceId: string;
  groupIds: string[];
  canceled: boolean;     // true if pointercancel fired
}
```

## Design decisions

- **Activation threshold** — drag doesn't start until the pointer moves beyond `activationDistance`. This prevents accidental drags on click.
- **Group dragging** — `getDragGroup` resolves which items move together (e.g. a folder and its children). The source is always included automatically.
- **No built-in reordering** — the library handles drag detection and state only. Reorder logic (where to drop, how to reparent) is left to the consumer. This keeps the library generic.
- **Window-level listeners** — move/up/cancel listeners are attached to `window` during active drag so the gesture continues even if the pointer leaves the element.
