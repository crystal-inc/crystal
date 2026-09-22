import { expect, it } from 'vitest';
import {
  headStrength,
  orderHeads,
} from '@/features/canvas-autocomplete/catalogue/headStrength';
import type { ActionHead, ActionOption } from '@/features/canvas-autocomplete/actionSpaceTypes';

const option = (outcomeKey: string, evidenceIds: string[]): ActionOption => ({
  id: outcomeKey, description: outcomeKey, outcomeKey, evidenceIds, compile: () => null,
});
const head = (targetId: string, operation: string, options: ActionOption[]): ActionHead => ({
  targetId, operation, options,
});
const standing = (id: string) =>
  id.startsWith('sib') ? { rank: Number(id.slice(3)), sibling: true }
  : id === 'near' ? { rank: 5, sibling: false }
  : id === 'far' ? { rank: 20, sibling: false }
  : undefined;

it('is 1 when every near reference agrees on one outcome', () => {
  expect(headStrength(head('t', 'cornerRadius', [option('r16', ['sib0', 'sib1', 'sib2', 'near'])]), standing)).toBe(1);
});
it('is low when near references all disagree', () => {
  const h = head('t', 'style:fills', ['sib0', 'sib1', 'sib2', 'near'].map((id) => option(id, [id])));
  expect(headStrength(h, standing)).toBe(0.25);
});
it('is 0 when only presets or far references back the options', () => {
  expect(headStrength(head('t', 'cornerRadius', [option('p8', []), option('r4', ['far'])]), standing)).toBe(0);
});

it('orders selection before descendants, propagation first, then by strength', () => {
  const strong = head('root', 'cornerRadius', [option('r16', ['sib0', 'sib1'])]);
  const weak = head('root', 'style:fills', [option('a', ['sib0']), option('b', ['sib1'])]);
  const propagate = head('root', 'propagate:opacity', [option('to', ['root'])]);
  const child = head('child', 'opacity', [option('o', ['sib0', 'sib1'])]);
  const none = head('root', 'opacity', [option('p', ['far'])]);
  const args = { roots: new Set(['root']), invoked: false };
  const result = orderHeads([child, none, weak, strong, propagate], () => standing, args);
  expect(result.heads).toEqual([propagate, strong, weak, child]);
  expect(result.unsupported).toBe(1);
  expect(
    orderHeads([child, none, strong], () => standing, { ...args, invoked: true }).heads,
  ).toEqual([strong, child, none]);
});
