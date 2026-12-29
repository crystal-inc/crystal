import type { BaseNode } from '../nodes/types';
import { getInstanceRootNameOverride } from './instanceOverrideStorage';
import { createCacheScope } from '@repo/shared';

export type NamedNode = Pick<BaseNode, 'name' | 'type'> &
  Partial<Pick<BaseNode, 'components'>>;

export type NameNumber = number | bigint;

export function authoredName(node: NamedNode): string {
  return node.components?.instance
    ? (getInstanceRootNameOverride(
        node.components.instanceOverrides?.properties,
      ) ?? node.name)
    : node.name;
}

/** Find a canonical integer suffix without allocating a regex match. */
function suffixStart(name: string): number {
  const start = name.lastIndexOf(' ') + 1;
  if (start === 0 || start === name.length) return -1;
  if (name.charCodeAt(start) === 48 && start + 1 < name.length) return -1;
  for (let i = start; i < name.length; i++) {
    const digit = name.charCodeAt(i);
    if (digit < 48 || digit > 57) return -1;
  }
  return start;
}

export function nameBase(name: string): string {
  const start = suffixStart(name);
  return start < 0 ? name : name.slice(0, start - 1);
}

/** Share the same suffix accounting for live names and retained paste names. */
export function reserveSuffix(
  highest: Map<string, NameNumber>,
  name: string,
): void {
  const start = suffixStart(name);
  if (start < 0) return;
  const suffix = name.slice(start);
  const value = Number(suffix);
  const number = Number.isSafeInteger(value) ? value : BigInt(suffix);
  const base = name.slice(0, start - 1);
  if (number > (highest.get(base) ?? 0)) highest.set(base, number);
}

export interface NameUsage {
  has(name: string): boolean;
  highest(base: string): NameNumber;
  release(): void;
}

/**
 * The committed shadow owns one lazy name index. Counts preserve duplicate
 * authored names. Only the affected family can need a new maximum after a
 * removal. All entries are bounded by live names and cleared with the shadow.
 * A synchronous naming action sees the names from its first assignment,
 * even if its writer publishes a change between assignments.
 */
export class NodeNames {
  private readonly scope = createCacheScope();
  private readonly counts = this.scope.map<string, number>();
  private readonly maxima = this.scope.map<string, NameNumber>();
  private readonly families = this.scope.map<string, Set<string>>();
  private readers = 0;
  private retired = false;

  constructor(nodes: Iterable<BaseNode>) {
    for (const node of nodes) this.add(authoredName(node));
  }

  private add(name: string): void {
    if (typeof name !== 'string') return;
    const count = this.counts.get(name) ?? 0;
    this.counts.set(name, count + 1);
    if (count || suffixStart(name) < 0) return;
    const base = nameBase(name);
    let family = this.families.get(base);
    if (!family) this.families.set(base, (family = new Set()));
    // An absent maximum on an existing family is pending a rebuild.
    if (!family.size || this.maxima.has(base)) reserveSuffix(this.maxima, name);
    family.add(name);
  }

  private remove(name: string): void {
    const count = this.counts.get(name);
    if (count === undefined) return;
    if (count > 1) {
      this.counts.set(name, count - 1);
      return;
    }
    this.counts.delete(name);
    const base = nameBase(name);
    const family = this.families.get(base);
    if (!family?.delete(name)) return;
    if (family.size === 0) this.families.delete(base);
    if (name === `${base} ${this.maxima.get(base)}`) this.maxima.delete(base);
  }

  /** Return false when an outstanding reader keeps the old snapshot. */
  update(previous: BaseNode | undefined, node?: BaseNode): boolean {
    const before = previous && authoredName(previous);
    const after = node && authoredName(node);
    if (before === after) return true;
    if (this.readers) {
      this.dispose();
      return false;
    }
    if (before !== undefined) this.remove(before);
    if (after !== undefined) this.add(after);
    return true;
  }

  acquire(): NameUsage {
    this.readers++;
    return {
      has: (name) => this.counts.has(name),
      highest: (base) => {
        if (!this.maxima.has(base)) {
          const family = this.families.get(base);
          if (family)
            for (const name of family) reserveSuffix(this.maxima, name);
        }
        return this.maxima.get(base) ?? 0;
      },
      release: () => {
        if (--this.readers === 0 && this.retired) this.scope.dispose();
      },
    };
  }

  dispose(): void {
    this.retired = true;
    if (!this.readers) this.scope.dispose();
  }
}
