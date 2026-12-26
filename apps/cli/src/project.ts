// A project on disk: its sources (by the shared rule), its Crystal state in
// `.crystal/`, and how it runs (`.crystal/crystal.json`).

import {
  lstat,
  mkdir,
  readFile,
  readdir,
  stat,
  writeFile,
} from 'node:fs/promises';
import { dirname, join, relative, sep } from 'node:path';
import {
  isSourceFile,
  SKIPPED_DIRECTORIES,
} from '@repo/code-link/projectFiles';

export const STATE_DIR = '.crystal';
export const CONFIG_PATH = `${STATE_DIR}/crystal.json`;
export const DESIGN_PATH = `${STATE_DIR}/design.crystal`;
export const CONTRACT_PATH = `${STATE_DIR}/contract.json`;

/**
 * Refuses a `.crystal/` that is a link, or has one for a file of its own:
 * writing through it would replace another file, such as a source.
 */
async function assertStateNotLinked(dir: string): Promise<void> {
  for (const path of [STATE_DIR, CONFIG_PATH, DESIGN_PATH, CONTRACT_PATH]) {
    const found = await lstat(join(dir, path)).catch(
      (error: NodeJS.ErrnoException) => {
        if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return null;
        throw error;
      },
    );
    if (found?.isSymbolicLink())
      throw new Error(
        `${path} is a link. Replace it with a real ${path === STATE_DIR ? 'folder' : 'file'}: writing through it would change another one.`,
      );
  }
}

/** Bounds a read, so a mistaken directory fails instead of filling memory. */
const MAX_FILES = 2000;
const MAX_FILE_BYTES = 1024 * 1024;

export interface ProjectConfig {
  /** the command that serves the program; `{port}` is replaced with a free port */
  readonly run: string;
  /** where it serves; `{port}` as above. Default `http://localhost:{port}/` */
  readonly url?: string;
  readonly viewport?: { readonly w: number; readonly h: number };
}

export const DEFAULT_VIEWPORT = { w: 1440, h: 900 } as const;

/**
 * The text of a file, exactly: written back it gives the same bytes, a byte
 * order mark included. A file in another encoding is refused, because its
 * letters could only be read as replacement characters and saved as those.
 */
async function readText(dir: string, path: string): Promise<string> {
  const bytes = await readFile(join(dir, path));
  try {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(
      bytes,
    );
  } catch {
    throw new Error(
      `${path} is not UTF-8 text. Save it as UTF-8 and run the command again.`,
    );
  }
}

export async function readSources(dir: string): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  const walk = async (at: string): Promise<void> => {
    for (const entry of await readdir(at, { withFileTypes: true })) {
      const full = join(at, entry.name);
      if (entry.isDirectory()) {
        if (!SKIPPED_DIRECTORIES.has(entry.name)) await walk(full);
        continue;
      }
      if (!entry.isFile() || !isSourceFile(entry.name)) continue;
      if ((await stat(full)).size > MAX_FILE_BYTES) continue;
      if (out.size >= MAX_FILES)
        throw new Error(
          `More than ${MAX_FILES} source files in ${dir}: is this the project's folder?`,
        );
      const path = relative(dir, full).split(sep).join('/');
      out.set(path, await readText(dir, path));
    }
  };
  await walk(dir);
  return out;
}

export async function readConfig(dir: string): Promise<ProjectConfig | null> {
  await assertStateNotLinked(dir);
  try {
    const config = JSON.parse(
      await readFile(join(dir, CONFIG_PATH), 'utf8'),
    ) as Partial<ProjectConfig>;
    if (typeof config.run !== 'string' || !config.run.trim())
      throw new Error(
        `${CONFIG_PATH} needs "run": the command that serves the project`,
      );
    return config as ProjectConfig;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
}

export async function writeState(
  dir: string,
  path: string,
  text: string,
): Promise<void> {
  await assertStateNotLinked(dir);
  await mkdir(dirname(join(dir, path)), { recursive: true });
  await writeFile(join(dir, path), text);
}

export async function readState(
  dir: string,
  path: string,
): Promise<string | null> {
  await assertStateNotLinked(dir);
  try {
    return await readText(dir, path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
}

/**
 * Writes files planned against the texts they had (`null`: no file yet). When
 * somebody saved one of them since, nothing is written and the error names it.
 * One whose text stays the same was only read for the plan, and is not written.
 * When the disk refuses one half way, the error says which files were written.
 */
export async function replaceFiles(
  dir: string,
  files: ReadonlyArray<{
    readonly path: string;
    readonly text: string;
    readonly expected: string | null;
  }>,
): Promise<void> {
  const current = await Promise.all(
    files.map(({ path }) => readState(dir, path)),
  );
  const changed = files.filter((file, i) => current[i] !== file.expected);
  if (changed.length)
    throw new Error(
      `${changed.map(({ path }) => path).join(', ')} changed while this ran, so nothing was written. Run the command again.`,
    );
  const replaced = files.filter(({ text, expected }) => text !== expected);
  const written: string[] = [];
  for (const { path, text } of replaced) {
    try {
      await writeState(dir, path, text);
    } catch (error) {
      const waiting = replaced.slice(written.length + 1).map((f) => f.path);
      throw new Error(
        [
          `${path} could not be written: ${(error as Error).message}.`,
          `Already written: ${written.join(', ') || 'nothing'}.`,
          ...(waiting.length ? [`Not written: ${waiting.join(', ')}.`] : []),
        ].join(' '),
        { cause: error },
      );
    }
    written.push(path);
  }
}
