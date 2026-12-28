import { afterEach, expect, it, vi } from 'vitest';
import { createAgentChatNames } from '@/features/agent/application/agentChatNames';

afterEach(() => localStorage.clear());

it('keeps the names of an account on the device, apart from another account’s', () => {
  const names = createAgentChatNames('ada');
  const changed = vi.fn();
  names.subscribe(changed);
  names.rename('s1', '  Pricing page ');
  names.rename('s2', '   ');
  expect(changed).toHaveBeenCalledOnce();
  expect(names.getSnapshot()).toEqual({ s1: 'Pricing page' });
  expect(createAgentChatNames('ada').getSnapshot()).toEqual({
    s1: 'Pricing page',
  });
  expect(createAgentChatNames('bob').getSnapshot()).toEqual({});
});

it('keeps a name another window gave meanwhile', () => {
  const here = createAgentChatNames('ada');
  createAgentChatNames('ada').rename('s1', 'There');
  here.rename('s2', 'Here');
  expect(createAgentChatNames('ada').getSnapshot()).toEqual({
    s1: 'There',
    s2: 'Here',
  });
});
