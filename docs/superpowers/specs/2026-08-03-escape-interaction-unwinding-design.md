# Escape Interaction Unwinding

## Goal

Make Escape unwind exactly one editor interaction state per physical key press. Escape is not document undo: it must preserve the canvas as it appears when the key is pressed, except for transient state that has not produced a valid document object.

## Core Contract

Escape resolves the highest-priority active state and stops. A handled press must not fall through to tool reset or selection clearing. Repeated `keydown` events from holding the key do not count as additional presses.

The priority order is:

1. Focused local UI.
2. Active canvas gesture or staged creation.
3. Idle edit mode.
4. Non-default tool.
5. Selection while already on the default Move tool.

## Behavior

### Focused Local UI

Inputs, menus, dialogs, pickers, and other focused controls retain their local Escape behavior and prevent the canvas fallback from running.

Image and SVG placement has two states:

- Before a location is chosen, Escape cancels the pending placement.
- After a location is chosen and insertion has started, Escape is consumed without cancelling the insertion or advancing to another Escape action. The placement UI must prevent a second placement while the insertion is in flight.

### Active Canvas Gestures

Continuous gestures finish at their currently previewed state, using the same document commit semantics as pointer release:

- node movement, including Alt-drag duplication;
- resize, rotate, and scale;
- corner-radius adjustment;
- path vertex and handle movement;
- shape, frame, section, slice, text-box, line, and arrow creation;
- pencil creation;
- hand-tool panning.

The Escape press consumes the gesture. Any later physical `pointerup` from the same pointer sequence is ignored and must not create a second commit. A successful document gesture produces at most one undo entry.

Marquee selection is the exception: Escape is consumed but does not stop, commit, revert, or otherwise change the marquee. The gesture continues until its normal pointer termination.

Window blur, page hiding, lost pointer capture, `pointercancel`, context changes, and engine reset keep their existing cancellation semantics. They do not adopt Escape's finish-in-place behavior.

### Pen Creation

Escape while Pen has one staged point discards the invalid draft and leaves Pen active.

Escape with two or more staged points commits the current open path and leaves Pen active. Clicking the first point may continue to use the existing close-and-commit behavior.

Continuing a committed open path by reconnecting Pen to one of its endpoints is out of scope. The implementation must leave a clear TODO at the Pen endpoint-resolution boundary; supporting this later will require endpoint hit testing and updating an existing path rather than creating a new path node.

### Idle Edit Modes

With no active pointer gesture:

- Escape exits text editing while preserving typed content and selection.
- Escape exits path editing while preserving the path and selection.

These actions consume the press. They do not also change the tool or clear selection.

### Tool Reset

When no higher-priority state handles Escape and the active tool is not the default Move tool, Escape selects `move/move`. This includes resetting the Hand subtool, whose primary tool is already `move`.

Tool reset preserves the current node selection. Therefore a newly created selected shape follows this sequence:

1. First Escape finishes creation in place and leaves the creation tool active.
2. Second Escape selects `move/move` and preserves the shape selection.
3. Third Escape clears the shape selection.
4. Further Escape presses do nothing until another state becomes active.

### Selection

When the editor is idle on `move/move`:

- If one or more nodes are selected, Escape clears the entire selection.
- If no nodes are selected, Escape does nothing.

Escape never replaces the selection with a common parent. Tab and other selection-navigation shortcuts retain their existing behavior.

## Architecture

Introduce one Escape coordinator for canvas-owned behavior. Escape consumers report whether they handled the current physical press, and dispatch stops at the first consumer. The coordinator must not depend on DOM propagation between multiple listeners on the same target; `stopPropagation()` alone is not a sufficient arbitration mechanism.

The interaction layer exposes Escape handling for the currently active handler. Active handlers implement one of three explicit responses:

- finish the current preview in place;
- consume without changing state, used by marquee;
- decline because no interaction is active.

After interaction handling, the coordinator checks idle edit modes, then resets the tool, then clears selection. Local product UI such as image placement continues to intercept Escape before the canvas coordinator and must distinguish pending placement from insertion in flight.

Async finalization locks Escape progression until the commit settles. A second physical press during that interval is consumed without performing the next fallback action.

## Testing

Tests must cover:

- every primary tool and persisted subtool returning to `move/move` while preserving selection;
- no-op Escape on idle `move/move` with no selection;
- immediate full deselection on idle `move/move` with single, multiple, nested, or mixed-parent selections;
- one-state-per-press sequences for creation, tool reset, and deselection;
- `event.repeat` not advancing the sequence;
- finish-in-place and exactly one commit for each continuous gesture family;
- later `pointerup` not duplicating an Escape-finalized commit;
- marquee consuming Escape without changing or ending the gesture;
- Pen behavior for zero, one, two, and multiple points;
- text and path edit exit preserving document content and selection;
- pending image/SVG cancellation before placement;
- in-flight image/SVG insertion ignoring Escape and preventing duplicate placement;
- local input, dialog, and menu Escape behavior not reaching the canvas coordinator;
- async success and failure cleaning up transient state without advancing to tool reset;
- unchanged cancellation behavior for blur, page hide, lost capture, `pointercancel`, context changes, and reset;
- equivalent behavior in web and native hosts through the shared interaction path.

## Non-goals

- Reconnecting Pen to endpoints of committed paths.
- Turning Escape into document undo.
- Changing normal pointer-release semantics.
- Changing Tab or other selection-navigation shortcuts.
- Changing the local Escape contracts of property inputs, dialogs, or menus.
