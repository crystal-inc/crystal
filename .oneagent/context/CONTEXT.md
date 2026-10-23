# Crystal

Shared language for the design document and canvas.

## Language

**Slice**:
An invisible document-space export viewport that crops the composed scene and
owns no structural content.
_Avoid_: Slice contents, slice container

## Selection

**Shape, not box.** A hit is tested against the element as drawn — a rotated
rectangle, a polygon, a star — not the box around it. A slice is hit on its
outline only; its interior is pass-through.

**A selected element's box is a grab surface.** Clicking inside it but beside the
shape keeps the selection. With nothing selected, the same click selects nothing.

**Stable selection.** Except for ordinary root frames, selecting a container
does not enter it. Hover and a single click over its descendants stay on that
container; a completed double-click
enters at most one direct child. A drag or cancellation never enters. Once a child
is selected, its siblings are reachable by hover and a single click; another branch
stays closed regardless of equal depth. Selecting the parent closes its children
again. Text/path entry selects the child; a separate double-click edits it.

**Root frames.** Sections do not add a level to selection. An ordinary frame
under only Sections behaves like a frame directly on the page: its direct
children are reachable by hover and a single click both with no selection and
when the frame itself is selected. Nested containers retain double-click entry;
Auto Layout retains its own entry rules.

**Containers.** A container's body is hit when it is empty or already entered;
otherwise its children are, and the container is taken by its name. A name is
always a hit surface for its own element. A component set is never hit — hits
pass through it, which is what makes its variants directly reachable. Hidden and
locked elements are never hit.

**A group has neither body nor name.** It is hit through its children and is
atomic: a hit on a descendant takes the group, and a completed double-click
enters a child. Only holding a selected descendant opens a container to siblings.
The same rule applies to Auto Layout, components and logical instance layers;
Auto Layout gap/padding controls keep their independent interaction priority.

**Hover shows exactly what one click will select.** Hidden child hover does not
suppress the selected element's own contour. Initial pointing with no selection
keeps the root-container rules above. Layers and name labels select directly.

**One click selects whatever is hovered, and nothing when nothing is.** With no
selection, an ordinary root frame's empty body stays pass-through when it has
children; its name selects the frame. Auto Layout also offers its body.

**Coincident boxes.** With no selection, matching parent/child size, turn and
place gives initial hover and first click to the direct parent. Partial marquee
retains its parent-entry guard. Inside an entered scope, even a full-size sibling
is one click away; an already selected child stays targeted.

Cmd/Ctrl-click takes the deepest element. Option/Alt-drag duplicates the resolved
drag selection. Text and Path keep their own editing gestures once available
in the current scope.
