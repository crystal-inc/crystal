import { describe, expect, it } from 'vitest';
import { designState } from '../src/design';
import { designTree } from '../src/designTree';
import type { Contract } from '../src/contract';

const page = (layers: string, tokens = '') =>
  `<Crystal version="1">${tokens}<Page id="page" name="Page">${layers}</Page></Crystal>`;
const claims = (text: string, id: string) =>
  designState(text, {
    nodes: { [id]: { frameKey: id, tag: 'Frame' } },
  } as unknown as Contract).values.get(id)!;
const solid = (over: object = {}) => ({
  paint: { type: 'solid', color: { r: 0, g: 0, b: 1, a: 1 } },
  opacity: 1,
  visible: true,
  referenceId: 'fill',
  ...over,
});
const box = (fill: unknown, bind = '') =>
  page(
    `<Frame id="box" name="Box" x={0} y={0} w={100} h={40} fill={${JSON.stringify(fill)}} ${bind}/>`,
    '<Tokens id="code" name="Code">\n color.accent: color = "#e8590c"\n</Tokens>',
  );
const text = (body: string) =>
  page(
    `<Text id="t" name="T" x={0} y={0} w={100} h={40} fill="#000000">${body}</Text>`,
  );

describe('what a design says of a fill', () => {
  it.each([
    ['one colour', [solid()], '#0000ff'],
    ['a colour let through', [solid({ opacity: 0.4 })], '#0000ff66'],
    ['a hidden one', [solid({ visible: false })], undefined],
    ['two of them', [solid(), solid({ opacity: 0.5 })], undefined],
    ['none', [], undefined],
  ])('%s', (_, fill, expected) => {
    expect(claims(box(fill), 'box').fill).toBe(expected);
    expect(designTree(box(fill)).layers[0]!.fill).toBe(expected);
  });

  it('lets a token through as much as the fill it is bound to', () => {
    const bound = (opacity: number) =>
      box(
        [solid({ opacity })],
        'bind={{"fill:fill:paint":{"source":"{color.accent}"}}}',
      );
    expect(claims(bound(1), 'box').fill).toBe('#e8590c');
    expect(claims(bound(0.4), 'box').fill).toBe('#e8590c66');
  });
});

describe('what a design says of a text', () => {
  it('keeps its paragraphs apart', () => {
    const two = text('<p>Hello</p><p>big world</p>');
    expect(claims(two, 't').text).toBe('Hello\nbig world');
    expect(designTree(two).layers[0]!.text).toBe('Hello\nbig world');
  });

  it('states a size and a weight only when all of it has them', () => {
    expect(
      claims(text('<b><span size={18}>Pick a plan</span></b>'), 't'),
    ).toMatchObject({ fontSize: 18, fontWeight: 700 });
    const mixed = claims(
      text(
        '<span size={18}>Pick a plan, </span><b><span size={30}>any time</span></b>',
      ),
      't',
    );
    expect(mixed.text).toBe('Pick a plan, any time');
    expect(mixed).not.toHaveProperty('fontSize');
    expect(mixed).not.toHaveProperty('fontWeight');
  });
});
