import {
  closeSync,
  existsSync,
  fsyncSync,
  lstatSync,
  openSync,
  readFileSync,
  realpathSync,
  readdirSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, resolve } from 'node:path';
export function readJson(path) {
  if (!existsSync(path)) return null;
  if (lstatSync(path).size > 65536)
    throw Error('Backup state is unexpectedly large');
  return JSON.parse(readFileSync(path, 'utf8'));
}
export function writeJson(path, value) {
  const temporary = `${path}.tmp`;
  const fd = openSync(temporary, 'w', 0o600);
  try {
    writeFileSync(fd, JSON.stringify(value) + '\n');
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
  renameSync(temporary, path);
  syncDirectory(dirname(path));
}
export function syncDirectory(path) {
  const fd = openSync(path, 'r');
  try {
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
}
export function removeState(path) {
  if (existsSync(path)) {
    unlinkSync(path);
    syncDirectory(dirname(path));
  }
}
export function treeBytes(path) {
  if (!existsSync(path)) return 0;
  const stat = lstatSync(path);
  if (stat.isSymbolicLink())
    throw Error('Unexpected symlink in backup-owned storage');
  return stat.isDirectory()
    ? readdirSync(path).reduce(
        (sum, name) => sum + treeBytes(join(path, name)),
        0,
      )
    : stat.size;
}

/** Resolve existing ancestors too, so missing tails cannot hide a symlink alias. */
export function existingAncestor(path) {
  let current = path;
  for (;;) {
    try {
      lstatSync(current);
      return current;
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
      const parent = dirname(current);
      if (parent === current) throw error;
      current = parent;
    }
  }
}
export function canonicalPath(path) {
  const absolute = resolve(path);
  const ancestor = existingAncestor(absolute);
  return join(realpathSync(ancestor), absolute.slice(ancestor.length));
}
export function validateTrustedAncestors(path) {
  for (let current = existingAncestor(path); ; current = dirname(current)) {
    const stat = lstatSync(current);
    const writable = (stat.mode & 0o022) !== 0;
    if (
      !stat.isDirectory() ||
      ![0, process.getuid()].includes(stat.uid) ||
      (writable && !(stat.mode & 0o1000))
    )
      throw Error('Backup paths require trusted directory ancestors');
    if (dirname(current) === current) break;
  }
}
