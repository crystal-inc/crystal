import { StrictMode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { ApiProvider } from '@/shared/api/ApiProvider';

afterEach(cleanup);

it('preserves query opt-in for focus and visibility events across StrictMode mounts', async () => {
  const ordinary = vi.fn(async () => 'ordinary');
  const returning = vi.fn(async () => returning.mock.calls.length);
  function Queries() {
    useQuery({ queryKey: ['ordinary'], queryFn: ordinary, staleTime: 0 });
    const query = useQuery({
      queryKey: ['returning'],
      queryFn: returning,
      refetchOnWindowFocus: 'always',
    });
    return <output>{query.data}</output>;
  }
  render(
    <StrictMode>
      <ApiProvider>
        <Queries />
      </ApiProvider>
    </StrictMode>,
  );
  expect(await screen.findByText('1')).toBeTruthy();
  act(() => window.dispatchEvent(new Event('focus')));
  expect(await screen.findByText('2')).toBeTruthy();
  expect(ordinary).toHaveBeenCalledTimes(1);
  act(() => window.dispatchEvent(new Event('visibilitychange')));
  expect(await screen.findByText('3')).toBeTruthy();
  expect(ordinary).toHaveBeenCalledTimes(1);
});
