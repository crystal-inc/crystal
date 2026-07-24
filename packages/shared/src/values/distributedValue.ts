export interface UniformValue<T> {
  readonly kind: 'uniform';
  readonly value: T;
}

export interface PartValue<Values, Kind extends string> {
  readonly kind: Kind;
  readonly values: Values;
}

export function uniformValue<T>(value: T): UniformValue<T> {
  return { kind: 'uniform', value };
}

export function isUniformValue<T>(
  value: UniformValue<T> | { readonly kind: string },
): value is UniformValue<T> {
  return value.kind === 'uniform';
}

export function uniformValueOrNull<T>(
  value: UniformValue<T> | { readonly kind: string },
): T | null {
  return isUniformValue(value) ? value.value : null;
}

export function createDistributedValueOperations<
  const Kind extends string,
  const Keys extends readonly PropertyKey[],
>(kind: Kind, keys: Keys) {
  type Key = Keys[number];
  type Values<T> = Readonly<Record<Key, T>>;
  type PerValue<T> = PartValue<Values<T>, Kind>;
  type Value<T> = UniformValue<T> | PerValue<T>;

  const copyValues = <T>(values: Values<T>): Values<T> => {
    const copy = {} as Record<Key, T>;
    for (const key of keys as readonly Key[]) copy[key] = values[key];
    return copy;
  };

  const perValue = <T>(values: Values<T>): PerValue<T> => ({
    kind,
    values: copyValues(values),
  });

  const valueAt = <T>(value: Value<T>, key: Key): T =>
    isUniformValue(value) ? value.value : value.values[key];

  const expand = <T>(value: Value<T>): Values<T> => {
    const expanded = {} as Record<Key, T>;
    for (const key of keys as readonly Key[])
      expanded[key] = valueAt(value, key);
    return expanded;
  };

  const withValue = <T>(value: Value<T>, key: Key, next: T): PerValue<T> =>
    perValue({ ...expand(value), [key]: next });

  const mapValues = <T, U>(
    values: Values<T>,
    map: (value: T, key: Key) => U,
  ): Values<U> => {
    const mapped = {} as Record<Key, U>;
    for (const key of keys as readonly Key[])
      mapped[key] = map(values[key], key);
    return mapped;
  };

  const mapValue = <T, U>(
    value: Value<T>,
    map: (part: T, key?: Key) => U,
  ): Value<U> => {
    if (isUniformValue(value)) return uniformValue(map(value.value));
    return perValue(mapValues(value.values, map));
  };

  const cloneValue = <T>(value: Value<T>): Value<T> =>
    isUniformValue(value) ? uniformValue(value.value) : perValue(value.values);

  const valuesEqual = <T>(
    a: Values<T>,
    b: Values<T>,
    equal: (left: T, right: T) => boolean = Object.is,
  ): boolean => (keys as readonly Key[]).every((key) => equal(a[key], b[key]));

  const valueEqual = <T>(
    a: Value<T>,
    b: Value<T>,
    equal: (left: T, right: T) => boolean = Object.is,
  ): boolean => {
    if (a.kind !== b.kind) return false;
    if (isUniformValue(a) && isUniformValue(b)) return equal(a.value, b.value);
    if (!isUniformValue(a) && !isUniformValue(b)) {
      return valuesEqual(a.values, b.values, equal);
    }
    return false;
  };

  const isPerValue = <T>(value: Value<T>): value is PerValue<T> =>
    value.kind === kind;

  return {
    perValue,
    valueAt,
    expand,
    withValue,
    mapValues,
    mapValue,
    cloneValue,
    valuesEqual,
    valueEqual,
    isPerValue,
  };
}
