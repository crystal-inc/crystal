import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import type { ProgramDefinition } from '@repo/paint';
import { useProgramDefinition } from '@/features/editor/core/hooks/useProgramDefinition';
import { WorkspaceTesting } from '@repo/workspace/testing';
import { WorkspaceDocProvider } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { renderWithDoc } from '../../../_test-utils';

const grain: ProgramDefinition = {
  id: 'grain',
  name: 'Grain',
  role: 'fill',
  source: 'half4 main(float2 p) { return half4(1); }',
  inputs: [],
};
const glow: ProgramDefinition = {
  id: 'glow',
  name: 'Glow',
  role: 'effect',
  source: 'half4 main(float2 p) { return half4(0); }',
  inputs: [],
  bleed: 12,
};

afterEach(cleanup);

function Probe({
  id,
  onRender,
}: {
  id: string | null;
  onRender: (definition: ProgramDefinition | null) => void;
}) {
  const definition = useProgramDefinition(id);
  onRender(definition);
  return <p>{definition?.name ?? 'none'}</p>;
}

it('returns the definition', async () => {
  const { doc } = await renderWithDoc(
    <Probe id="grain" onRender={() => {}} />,
    { setup: (d) => d.programs.upsert(grain) },
  );
  expect(doc.programs.get('grain')).toBeDefined();
  await screen.findByText('Grain');
});

it('re-renders only when its id changes', async () => {
  const seen: (ProgramDefinition | null)[] = [];
  const { doc } = await renderWithDoc(
    <Probe id="grain" onRender={(d) => seen.push(d)} />,
    { setup: (d) => d.programs.upsert(grain) },
  );
  await screen.findByText('Grain');
  const before = seen.length;
  const first = seen[seen.length - 1];
  await act(async () => {
    doc.programs.upsert(glow);
    await new Promise((resolve) => setTimeout(resolve, 10));
  });
  expect(seen.length).toBe(before);
  expect(seen[seen.length - 1]).toBe(first);
});

it('returns null for an unknown id and updates when it is upserted', async () => {
  const { doc } = await renderWithDoc(
    <Probe id="grain" onRender={() => {}} />,
  );
  await screen.findByText('none');
  await act(async () => {
    doc.programs.upsert(grain);
  });
  await screen.findByText('Grain');
});

it('returns null after remove', async () => {
  const { doc } = await renderWithDoc(
    <Probe id="grain" onRender={() => {}} />,
    { setup: (d) => d.programs.upsert(grain) },
  );
  await screen.findByText('Grain');
  await act(async () => {
    doc.programs.remove('grain');
  });
  await screen.findByText('none');
});

it('returns the definition once a doc awaiting authority hydrates', async () => {
  const doc = await WorkspaceTesting.open({
    workspaceId: `awaiting-${crypto.randomUUID()}`,
    onFreshDocument: async () => 'await-authority',
  });
  expect(doc.isAwaitingAuthority()).toBe(true);
  render(
    <WorkspaceDocProvider value={doc}>
      <Probe id="grain" onRender={() => {}} />
    </WorkspaceDocProvider>,
  );
  await screen.findByText('none');
  await act(async () => {
    await doc.completeFreshHydration('seed');
    doc.programs.upsert(grain);
  });
  await screen.findByText('Grain');
  doc.destroy();
});
