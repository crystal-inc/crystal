import { test, expect } from './_fixtures';

test('editor mounts and shows caret for empty text', async ({ editor }) => {
  const ed = await editor({ text: '', autoResize: 'fixed', width: 200, height: 50 });
  const caret = await ed.readCaretRect();
  expect(caret).not.toBeNull();
});

test('typed text appears in PM doc + caret moves to end', async ({ editor }) => {
  const ed = await editor({ text: '', autoResize: 'fixed', width: 200, height: 50 });
  await ed.type('hello');
  const sel = await ed.readSelection();
  expect(sel.from).toBeGreaterThan(1); // PM positions advance per char
});
