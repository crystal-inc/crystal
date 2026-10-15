import { type Page } from '@repo/api-contracts';
export async function collectResourcePages<T>(
  read: (after: string | null) => Promise<Page<T>>,
): Promise<T[]> {
  const items: T[] = [];
  const seen = new Set<string>();
  let after: string | null = null;
  do {
    const page = await read(after);
    items.push(...page.items);
    after = page.next;
    if (after && seen.has(after)) throw new Error('Repeated catalog cursor');
    if (after) seen.add(after);
  } while (after !== null);
  return items;
}
