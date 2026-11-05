import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { E2EDistributionIdentity } from '@/features/e2e-fixtures/E2EDistributionIdentity';

afterEach(cleanup);

it('exposes the verified online access revision and retires it for an offline identity', () => {
  const access = {
    schemaVersion: 1 as const,
    userId: 'confirmed-actor',
    edition: 'free' as const,
    revision: '9007199254740993',
  };
  const view = render(
    <E2EDistributionIdentity context={{ kind: 'online', access }} />,
  );
  const snapshot = () =>
    JSON.parse(
      screen.getByLabelText<HTMLInputElement>('E2E product access').value,
    );
  expect(snapshot().access).toEqual(access);
  expect(snapshot().offline).toBe(false);
  const granted = {
    ...access,
    edition: 'pro' as const,
    revision: '9007199254740994',
  };
  view.rerender(
    <E2EDistributionIdentity context={{ kind: 'online', access: granted }} />,
  );
  expect(snapshot().access).toEqual(granted);
  view.rerender(
    <E2EDistributionIdentity
      context={{
        kind: 'local-library',
        accountId: access.userId,
        libraryId: 'device-library',
      }}
    />,
  );
  expect(snapshot().access).toBeNull();
  expect(snapshot().offline).toBe(true);
});
