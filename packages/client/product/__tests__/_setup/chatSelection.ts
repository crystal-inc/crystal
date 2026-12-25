import type {} from '@vitest/browser-playwright';
import type { BrowserCommand } from 'vitest/node';

/** Drag into just the first pixels of a reference, rather than across its number. */
export const chatSelectionCommands = {
  chatSelectionScreenshot: (async ({ iframe }) =>
    (await iframe.locator('[data-selection-test]').screenshot()).toString(
      'base64',
    )) satisfies BrowserCommand<[]>,
  chatReferenceSnapshot: (async ({ iframe }) => {
    const host = iframe.locator('[data-selection-test]');
    const geometry = await host.evaluate((element) => {
      const paragraph = element
        .querySelector('.chat-inline-node')!
        .closest('p')!;
      const box = element.getBoundingClientRect();
      const relative = (rect: DOMRect) => ({
        x: rect.left - box.left,
        y: rect.top - box.top,
        width: rect.width,
        height: rect.height,
      });
      const textRect = (node: Node) => {
        const range = element.ownerDocument.createRange();
        range.selectNodeContents(node);
        return relative(range.getBoundingClientRect());
      };
      return {
        width: box.width,
        prefix: textRect(
          Array.from(paragraph.childNodes).find(
            (node) => node.nodeType === Node.TEXT_NODE,
          )!,
        ),
        suffix: textRect(
          Array.from(paragraph.childNodes).findLast(
            (node) => node.nodeType === Node.TEXT_NODE,
          )!,
        ),
        reference: relative(
          element.querySelector('.chat-inline-node')!.getBoundingClientRect(),
        ),
      };
    });
    return { png: (await host.screenshot()).toString('base64'), ...geometry };
  }) satisfies BrowserCommand<[]>,
  selectChatReference: (async ({ page, iframe }, side: 'left' | 'right') => {
    const editor = iframe.getByRole('textbox', { name: 'Ask AI' });
    if (await editor.count()) await editor.focus();
    const reference = iframe
      .locator('.chat-inline-node')
      .getByRole('button', { name: 'Preview photo.png', exact: true });
    const bounds = await reference.boundingBox();
    const host = iframe.locator('[data-selection-test]');
    const text = await host.evaluate((element, side) => {
      const paragraph = element
        .querySelector('.chat-inline-node')!
        .closest('p')!;
      const textNodes = Array.from(paragraph.childNodes).filter(
        (node) => node.nodeType === Node.TEXT_NODE,
      );
      const node = side === 'left' ? textNodes[0] : textNodes.at(-1);
      if (!node) throw new Error('Missing surrounding text');
      const range = element.ownerDocument.createRange();
      range.selectNodeContents(node);
      const box = range.getBoundingClientRect();
      const root = element.getBoundingClientRect();
      return {
        x: (side === 'left' ? box.left + 1 : box.right - 1) - root.left,
        y: box.top + box.height / 2 - root.top,
        width: root.width,
      };
    }, side);
    const box = await host.boundingBox();
    if (!bounds || !box) throw new Error('Missing reference');
    const scale = box.width / text.width;
    await page.mouse.move(box.x + text.x * scale, box.y + text.y * scale);
    await page.mouse.down();
    await page.mouse.move(
      side === 'left' ? bounds.x + 2 : bounds.x + bounds.width - 2,
      bounds.y + bounds.height / 2,
      { steps: 12 },
    );
    await page.mouse.up();
  }) satisfies BrowserCommand<['left' | 'right']>,
};
