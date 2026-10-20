/** Look up owned copy, excluding inherited keys and empty messages. */
export function messageForCode<Fallback extends string | null | undefined>(
  messages: Readonly<Record<string, string>>,
  code: unknown,
  fallback: Fallback,
): string | Fallback {
  if (typeof code !== 'string' || !Object.hasOwn(messages, code))
    return fallback;
  return messages[code] || fallback;
}
