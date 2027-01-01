import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const rulesDir = fileURLToPath(
  new URL('../../.oneagent/rules/', import.meta.url),
);

/** The frontmatter between the leading `---` markers, line by line. */
function frontmatter(text: string): string[] {
  const match = /^---\n([\s\S]*?)\n---\n/.exec(text);
  assert.ok(match, 'rule has frontmatter');
  return match[1]!.split('\n');
}

function scalar(lines: string[], key: string): string {
  const line = lines.find((entry) => entry.startsWith(`${key}: `));
  assert.ok(line, `has ${key}`);
  return line.slice(key.length + 2).replace(/^(['"])(.*)\1$/, '$2');
}

function list(lines: string[], key: string): string[] {
  const start = lines.indexOf(`${key}:`);
  assert.notEqual(start, -1, `has a ${key} list`);
  const items: string[] = [];
  for (const line of lines.slice(start + 1)) {
    const item = /^ {2}- (['"])(.*)\1$/.exec(line);
    if (!item) break;
    items.push(item[2]!);
  }
  return items;
}

/** Split a comma-separated glob list, leaving the commas inside braces. */
function splitGlobs(value: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let current = '';
  for (const char of value) {
    if (char === '{') depth++;
    if (char === '}') depth--;
    if (char === ',' && depth === 0) {
      out.push(current.trim());
      current = '';
    } else current += char;
  }
  out.push(current.trim());
  return out;
}

// Claude Code reads only `paths` from a rule and loads a rule without it at
// the start of every session, so every rule must carry it, scoped exactly as
// the `applyTo` (Copilot) and `globs` (Cursor) the same file declares.
for (const file of readdirSync(rulesDir).filter((name) =>
  name.endsWith('.md'),
)) {
  test(`${file} is scoped for Claude Code like its other agents`, () => {
    const lines = frontmatter(readFileSync(join(rulesDir, file), 'utf8'));
    const paths = list(lines, 'paths');
    assert.ok(paths.length > 0, 'paths is not empty');
    assert.deepEqual(paths, splitGlobs(scalar(lines, 'applyTo')));
    assert.deepEqual(paths, splitGlobs(scalar(lines, 'globs')));
  });
}
