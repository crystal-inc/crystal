/** A variant's physical layers at each logical path. The most recently indexed
 * member remains the preferred one, including after a move or removal. */
export class VariantLayerIndex<T> {
  private readonly preferred = new Map<string, T>();
  private shared?: Map<string, Set<T>>;

  get size(): number {
    return this.preferred.size;
  }

  get hasSharedPaths(): boolean {
    return !!this.shared?.size;
  }

  get(path: string): T | undefined {
    return this.preferred.get(path);
  }

  *alternates(path: string): Iterable<T> {
    const preferred = this.preferred.get(path);
    for (const member of this.shared?.get(path) ?? [])
      if (member !== preferred) yield member;
  }

  add(path: string, member: T): void {
    const previous = this.preferred.get(path);
    if (previous !== undefined && previous !== member) {
      const groups = (this.shared ??= new Map());
      let group = groups.get(path);
      if (!group) groups.set(path, (group = new Set([previous])));
      group.delete(member);
      group.add(member);
    }
    this.preferred.set(path, member);
  }

  remove(path: string, member: T): void {
    const group = this.shared?.get(path);
    if (!group) {
      if (this.preferred.get(path) === member) this.preferred.delete(path);
      return;
    }
    if (!group.delete(member)) return;
    if (this.preferred.get(path) === member) {
      let latest = member;
      for (const remaining of group) latest = remaining;
      this.preferred.set(path, latest);
    }
    if (group.size === 1) this.shared!.delete(path);
  }

  copy(): VariantLayerIndex<T> {
    const copy = new VariantLayerIndex<T>();
    for (const [key, value] of this.preferred) copy.preferred.set(key, value);
    if (this.shared?.size)
      copy.shared = new Map(
        [...this.shared].map(([key, group]) => [key, new Set(group)]),
      );
    return copy;
  }
}
