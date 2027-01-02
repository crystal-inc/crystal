/** Numbers each command of Figma's path data takes, and its tag in a `.fig` blob. */
const COMMANDS: Readonly<Record<string, { tag: number; numbers: number }>> = {
  Z: { tag: 0, numbers: 0 },
  M: { tag: 1, numbers: 2 },
  L: { tag: 2, numbers: 2 },
  Q: { tag: 3, numbers: 4 },
  C: { tag: 4, numbers: 6 },
};

/**
 * An outline from Figma's API ("M0 0L10 0C…Z", always absolute) as the command stream a `.fig`
 * file holds, which `decodeVectorCommands` reads. Stops at anything it does not know, as that does.
 */
export function encodeVectorCommands(path: string): Uint8Array {
  const tokens =
    path.match(/[a-z]|[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/gi) ?? [];
  const out = new DataView(new ArrayBuffer(tokens.length * 5));
  let length = 0;
  let at = 0;
  let command: string | undefined;
  while (at < tokens.length) {
    const token = tokens[at]!;
    if (/^[a-z]$/i.test(token)) {
      command = token === 'z' ? 'Z' : token;
      at += 1;
    } else if (command === 'M') command = 'L';
    const known = command === undefined ? undefined : COMMANDS[command];
    const numbers = known
      ? tokens.slice(at, at + known.numbers).map(Number)
      : [];
    // A number after a close belongs to no command.
    if (
      !known ||
      numbers.length < known.numbers ||
      numbers.some(Number.isNaN) ||
      (known.numbers === 0 && /^[-+.\d]/.test(token))
    )
      break;
    out.setUint8(length, known.tag);
    length += 1;
    for (const number of numbers) {
      out.setFloat32(length, number, true);
      length += 4;
    }
    at += known.numbers;
  }
  return new Uint8Array(out.buffer.slice(0, length));
}
