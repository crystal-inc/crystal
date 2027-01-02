import { afterEach, expect, it, vi } from 'vitest';
import { recognizeDesign } from '@/features/html-import/core/recognizeDesign';
import {
  htmlFragmentFormat,
  plainHtmlFormat,
} from '@/features/html-import/core/htmlDesignFormat';
import { paperFormat } from '@/features/html-import/paper/paperFormat';

const host = vi.hoisted(() => ({ current: undefined as unknown }));
vi.mock('@/platform/clientHostRegistry', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/platform/clientHostRegistry')>()),
  getOptionalClientHost: () => host.current,
}));
afterEach(() => {
  host.current = undefined;
});

const copied = (nodes: Record<string, object>, more: object = {}) =>
  `<!--<paper-paste-start data-embed="${JSON.stringify({
    topLevelNodeIds: Object.keys(nodes),
    nodes,
    ...more,
  })}"></paper-paste-start>-->`;
const layers = copied({
  a: { label: 'Home', styles: { width: '390px', height: 'auto' } },
});
const plain = (text: string) => recognizeDesign({ html: '', plain: text });

it('knows layers copied in Paper, by name and size', async () => {
  expect(await recognizeDesign({ html: layers, plain: 'Node IDs: a' })).toEqual(
    {
      format: paperFormat,
      text: layers,
      name: 'Home',
      size: { width: 390, height: 900 },
    },
  );
});

it('names a paste from Paper after its first layer that comes in', async () => {
  const button = { label: 'Instance', ref: { id: 'Ca1', props: {} } };
  const components = { Ca1: { name: 'Button', source: '' } };
  const nameOf = async (nodes: Record<string, object>) =>
    (await recognizeDesign({ html: copied(nodes, { components }), plain: '' }))
      ?.name;
  expect(
    await nameOf({ a: { label: 'Old', isVisible: false }, b: button }),
  ).toBe('Button');
  const renamed = { ...button, label: 'Buy', labelIsModified: true };
  expect(await nameOf({ a: renamed })).toBe('Buy');
});

it('asks the Mac app for layers the browser dropped, at once', async () => {
  const readClipboardHtml = vi.fn(async (): Promise<string | null> => layers);
  host.current = { files: { readClipboardHtml } };
  const asked = plain('Node IDs: a');
  expect(readClipboardHtml).toHaveBeenCalledOnce();
  expect(await asked).toMatchObject({ name: 'Home', text: layers });

  readClipboardHtml.mockResolvedValue('<b>other</b>');
  expect(await plain('Node IDs: a')).toBeNull();
  readClipboardHtml.mockRejectedValue(new Error('no clipboard'));
  expect(await plain('Node IDs: a')).toBeNull();
});

it.each([
  ['<!doctype html><title>Shop</title><body><p>x</p></body>', 'Shop', 1440],
  ['<!-- made by hand --> <html><body><p>x</p></body></html>', 'HTML', 1440],
  ['  <div class="a"><p>x</p></div>\n', 'HTML', 400],
  ['<style>p{color:red}</style><p>x</p>', 'HTML', 400],
  ['<my-card><p>x</p></my-card>', 'HTML', 400],
  [
    '<div title="<Card a={1}>">x</div><script>const a = <Card b={c} className="d" />;</script>',
    'HTML',
    400,
  ],
])('knows HTML code: %s', async (code, name, width) => {
  expect(await plain(code)).toMatchObject({
    format: width === 1440 ? plainHtmlFormat : htmlFragmentFormat,
    name,
    size: { width },
  });
});

it.each([
  '',
  'Hello',
  '<3',
  'a < b and c > d',
  '<notes>',
  '<div> is a tag',
  '<script>x()</script>',
  '<svg width="9"><rect width="9" height="9"/></svg>',
  "<div style={{ color: 'red' }}>x</div>",
  '<div className="flex">x</div>',
  '<section id="a"><Card title="x">y</Card></section>',
  '<ul>{items.map((item) => <li key={item.id}>x</li>)}</ul>',
])('leaves the rest to the canvas: %s', async (text) => {
  expect(await plain(text)).toBeNull();
});

it('leaves words copied from a web page as words', () => {
  expect(recognizeDesign({ html: '<p>Hello</p>', plain: 'Hello' })).toBeNull();
});
