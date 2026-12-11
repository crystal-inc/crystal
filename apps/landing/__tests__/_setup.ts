import { vi } from 'vitest';

/**
 * A component rendered on its own has no app router above it, as it has in
 * the page: `useRouter` gives one whose navigation does nothing, and every
 * other export of `next/navigation` (notFound, redirect…) stays real.
 */
vi.mock('next/navigation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/navigation')>()),
  useRouter: () => ({
    back: vi.fn(),
    forward: vi.fn(),
    prefetch: vi.fn(),
    push: vi.fn(),
    refresh: vi.fn(),
    replace: vi.fn(),
  }),
}));
