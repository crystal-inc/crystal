import { readFileSync } from 'node:fs';
export function readEnv(path) {
  const entries = new Map();
  for (const line of readFileSync(path, 'utf8').split(/\r?\n/)) {
    const match = /^([A-Z][A-Z0-9_]*)=(.*)$/.exec(line.trim());
    if (!match) continue;
    let value = match[2];
    if (
      (value.startsWith("'") && value.endsWith("'")) ||
      (value.startsWith('"') && value.endsWith('"'))
    )
      value = value.slice(1, -1);
    if (entries.has(match[1]))
      throw new Error(`Duplicate configuration key: ${match[1]}`);
    entries.set(match[1], value);
  }
  return entries;
}
