export type DeepPartial<T> = {
  [K in keyof T]?: T[K] extends object ? DeepPartial<T[K]> : T[K];
};

export function deepAssign<T extends object>(
  target: T,
  source: DeepPartial<T>,
): T {
  for (const key of Object.keys(source) as (keyof T)[]) {
    const sv = source[key];
    if (sv === undefined) continue;
    const tv = target[key];
    if (isPlainObject(tv) && isPlainObject(sv)) {
      deepAssign(tv, sv as DeepPartial<typeof tv>);
    } else {
      (target as Record<string, unknown>)[key as string] = sv;
    }
  }
  return target;
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return (
    typeof v === 'object' &&
    v !== null &&
    !Array.isArray(v) &&
    Object.getPrototypeOf(v) === Object.prototype
  );
}
