// A project on disk: its sources (by the shared rule), its Crystal state in
// `.crystal/`, and how it runs (`.crystal/crystal.json`).

import { mkdir, readFile, readdir, stat, writeFile } from 'node:fs/promises';
import { dirname, join, relative, sep } from 'node:path';
import {
  isSourceFile,
  SKIPPED_DIRECTORIES,
} from '@repo/code-link/projectFiles';

export const STATE_DIR = '.crystal';
export const CONFIG_PATH = `${STATE_DIR}/crystal.json`;
export const DESIGN_PATH = `${STATE_DIR}/design.crystal`;
export const CONTRACT_PATH = `${STATE_DIR}/contract.json`;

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
      out.set(
        relative(dir, full).split(sep).join('/'),
        await readFile(full, 'utf8'),
      );
    }
  };
  await walk(dir);
  return out;
}

export async function readConfig(dir: string): Promise<ProjectConfig | null> {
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
  await mkdir(dirname(join(dir, path)), { recursive: true });
  await writeFile(join(dir, path), text);
}

export async function readState(
  dir: string,
  path: string,
): Promise<string | null> {
  try {
    return await readFile(join(dir, path), 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
}
