import { afterEach, expect, it } from 'vitest';
import { WorkspaceTesting } from '@repo/workspace/testing';
import type { WorkspaceDoc } from '@repo/workspace';
import type { CrystalPatchOp } from '../../src/diff/patch';
import { diff } from '../../src/diff/diff';
import { parse } from '../../src/text/parse';
import { applyPatch } from '../../src/scene/applyPatch';
import { fromWorkspace } from '../../src/scene/fromWorkspace';

let doc: WorkspaceDoc;
let sequence = 0;
afterEach(async () => { await doc?.destroy(); });

async function seed(tokens: string, nodes: string, themes = '') {
  doc = await WorkspaceTesting.open({ workspaceId: `token-refresh-${sequence++}` });
  const parsed = parse(`<Crystal version="1">${tokens}${themes}<Page id="p" name="Page">${nodes}</Page></Crystal>`, { mode: 'strict' });
  expect(parsed.diagnostics).toEqual([]);
  expect((await applyPatch(doc, diff(fromWorkspace(doc), parsed.doc), { label: 'Seed' })).rejected).toEqual([]);
}
const card = (id: string, path: string) => `<Frame id="${id}" x={0} y={0} w={200} h={100} fill={[]} layout="column" gap={16} bind={{"layout:gap":{"source":"{${path}}"}}} />`;
const token = (setId: string, source: string): CrystalPatchOp => ({
  op: 'token', action: 'set', setId,
  token: { path: 'space.base', type: 'spacing', value: { type: 'spacing', source } },
});
const gap = (id: string) => fromWorkspace(doc).nodes.get(id)?.attrs.gap;

it('updates dependent expressions together with their token, including undo and redo', async () => {
  await seed('<Tokens id="base" name="Base">space.base: spacing = "8"\nspace.section: spacing = "{space.base} * 2"</Tokens>', card('card', 'space.section'));
  expect(gap('card')).toBe(16);
  expect((await applyPatch(doc, [token('base', '16')], { label: 'Change spacing' })).rejected).toEqual([]);
  expect(gap('card')).toBe(32);
  expect(doc.undo.peekUndoLabel()).toBe('Change spacing');
  doc.undo.undo();
  expect(gap('card')).toBe(16);
  expect(fromWorkspace(doc).tokenSets[0]?.tokens.find((item) => item.path === 'space.base')?.value).toEqual({ type: 'spacing', source: '8' });
  doc.undo.redo();
  expect(gap('card')).toBe(32);
});

it('resolves the fallback set after a status change or set removal', async () => {
  await seed('<Tokens id="base" name="Base">space.base: spacing = "8"</Tokens><Tokens id="brand" name="Brand">space.base: spacing = "24"</Tokens>', card('card', 'space.base'));
  expect(gap('card')).toBe(24);
  await applyPatch(doc, [{ op: 'tokenSet', action: 'update', id: 'brand', status: 'disabled' }], { label: 'Disable' });
  expect(gap('card')).toBe(8);
  await applyPatch(doc, [{ op: 'tokenSet', action: 'update', id: 'brand', status: 'enabled' }], { label: 'Enable' });
  expect(gap('card')).toBe(24);
  await applyPatch(doc, [{ op: 'tokenSet', action: 'remove', id: 'brand' }], { label: 'Remove' });
  expect(gap('card')).toBe(8);
});

it('keeps the last valid value for a missing token and resolves it when restored', async () => {
  await seed('<Tokens id="base" name="Base">space.base: spacing = "8"</Tokens>', card('card', 'space.base'));
  await applyPatch(doc, [{ op: 'token', action: 'remove', setId: 'base', path: 'space.base' }], { label: 'Remove token' });
  expect(gap('card')).toBe(8);
  expect(doc.propertySourceDiagnostics.getAll()).toEqual(expect.arrayContaining([expect.objectContaining({ code: 'missing-reference' })]));
  await applyPatch(doc, [token('base', '20')], { label: 'Restore token' });
  expect(gap('card')).toBe(20);
  expect(doc.propertySourceDiagnostics.getAll()).toEqual([]);
});

it('preserves local theme inheritance while updating shared paths', async () => {
  const sets = '<Tokens id="base" name="Base">space.base: spacing = "8"</Tokens><Tokens id="dark" name="Dark" status="disabled">space.base: spacing = "24"</Tokens>';
  const themes = '<Themes><ThemeGroup id="mode" name="Mode" active="light"><Theme id="light" name="Light" sets={{"base":"enabled"}} /><Theme id="dark-mode" name="Dark" sets={{"base":"enabled","dark":"enabled"}} /></ThemeGroup></Themes>';
  await seed(sets, card('light', 'space.base') + '<Frame id="local" x={0} y={200} w={200} h={100} themes={{"mode":"dark-mode"}}>' + card('dark-child', 'space.base') + '</Frame>', themes);
  expect(gap('light')).toBe(8);
  expect(gap('dark-child')).toBe(24);
  await applyPatch(doc, [token('base', '12'), token('dark', '32')], { label: 'Update both palettes' });
  expect(gap('light')).toBe(12);
  expect(gap('dark-child')).toBe(32);
});

it('re-evaluates rem values when the base font size changes', async () => {
  await seed('<Tokens id="base" name="Base">space.base: spacing = "1rem"</Tokens>', card('card', 'space.base'));
  await applyPatch(doc, [{ op: 'baseFontSize', value: 32 }], { label: 'Base font size' });
  expect(gap('card')).toBe(32);
});

it('rejects an unsupported binding after rolling back the entire token-and-node patch', async () => {
  doc = await WorkspaceTesting.open({ workspaceId: `token-refresh-${sequence++}` });
  const before = fromWorkspace(doc);
  const parsed = parse('<Crystal version="1"><Tokens id="system" name="System">ink: color = "#111111"</Tokens><Page id="p" name="Page"><Text id="copy" x={0} y={0} w={200} h={24} fill="#111111" bind={{"fill:missing:paint":{"source":"{ink}"}}}><span family="Inter" size={16}>Navigation</span></Text></Page></Crystal>', { mode: 'strict' });
  expect(parsed.diagnostics).toEqual([]);
  const result = await applyPatch(doc, diff(before, parsed.doc), { label: 'Invalid binding' });
  expect(result.applied).toBe(0);
  expect(result.createdRootIds).toEqual([]);
  expect(doc.valueSourceIndex.getAllConsumers()).toEqual([]);
  expect(result.rejected).toEqual(expect.arrayContaining([
    expect.objectContaining({ reason: 'invalid-attrs', message: expect.stringContaining('copy') }),
  ]));
  expect(result.rejected.every(({ message }) => message.includes('missing'))).toBe(true);
  expect(fromWorkspace(doc)).toEqual(before);
});
