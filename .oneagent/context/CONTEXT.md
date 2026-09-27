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

**Stable selection.** Clicking or hovering a selected element never targets its
ancestors. Clicking a descendant may select it.

**Containers.** A container's body is hit when it is empty or already entered;
otherwise its children are, and the container is taken by its name. A name is
always a hit surface for its own element. A component set is never hit — hits
pass through it, which is what makes its variants directly reachable. Hidden and
locked elements are never hit.

**A group has neither body nor name.** It is hit through its children and is
atomic: a hit on a descendant takes the group, until the group is selected and
the next click reaches inside.

**Hover shows exactly what one click will select.**

**One click selects whatever is hovered, and nothing when nothing is** — the
body of a frame WITH children hovers nothing, so it takes neither the frame nor
a child; that frame is taken by its name.

**Coincident boxes.** In default selection, matching parent/child size, turn and
place gives hover, first click and partial marquee to the direct parent.
An already selected child stays targeted; a completed second click enters it.

Cmd/Ctrl-click takes the deepest element. Option/Alt-drag duplicates the resolved
drag selection. Text and Path have their own exceptions, still to be written down.
