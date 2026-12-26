/** Copies text that is still being made; nothing is copied when that fails. */
export async function copyTextWhenReady(
  making: Promise<string>,
): Promise<void> {
  const { clipboard } = navigator;
  if (typeof ClipboardItem === 'undefined' || !clipboard.write)
    return clipboard.writeText(await making);
  // WebKit needs the clipboard write during the click, even if its data arrives later.
  const text = making.then(
    (value) => new Blob([value], { type: 'text/plain' }),
  );
  await Promise.all([
    making,
    clipboard.write([new ClipboardItem({ 'text/plain': text })]),
  ]);
}
