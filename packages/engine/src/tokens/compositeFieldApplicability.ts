export function compositeFieldApplies(
  field: { readonly visibleFor?: readonly string[] },
  parts: Readonly<Record<string, unknown>>,
): boolean {
  return (
    field.visibleFor === undefined ||
    field.visibleFor.includes(String(parts.type))
  );
}
