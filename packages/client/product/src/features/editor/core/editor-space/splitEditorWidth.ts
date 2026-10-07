/** Both pane layout and camera publication use the same approved two-view partition. */
export function splitEditorWidth(width: number) {
  const side = width / 3;
  return { main: width - side, side };
}
