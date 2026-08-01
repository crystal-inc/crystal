import { vi } from 'vitest';
import type { PanelPersistence } from '@/shared/panel';

export function createPanelStorage(initial: Record<string, unknown> = {}) {
  const values = new Map<string, unknown>(Object.entries(initial));
  const set = vi.fn((key: string, value: unknown) => {
    values.set(key, value);
  });
  const storage: PanelPersistence['storage'] = {
    get<T>(key: string, fallback: T): T {
      return (values.has(key) ? values.get(key) : fallback) as T;
    },
    set,
  };

  return { storage, set };
}
