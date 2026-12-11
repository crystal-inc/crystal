import type { landingCopy } from '../landing-copy';

/** English's shape with its words widened: what every language fills in. */
type Widen<T> = T extends string
  ? string
  : T extends readonly (infer Item)[]
    ? readonly Widen<Item>[]
    : T extends object
      ? { readonly [Key in keyof T]: Widen<T[Key]> }
      : T;

export type Copy = Widen<typeof landingCopy>;

/** `format('Download for {chip}', { chip: 'Intel' })` → `Download for Intel`. */
export function format(
  template: string,
  values: Readonly<Record<string, string>>,
): string {
  return template.replace(/\{(\w+)\}/g, (match, key: string) =>
    key in values ? (values[key] as string) : match,
  );
}
