import { invoke } from '@tauri-apps/api/core';

/**
 * The operating systems this shell can report itself as.
 *
 * The same three words `host_platform` answers with — compile-time `cfg` in
 * Rust, which is the only authority. The frontend must never derive its own OS
 * identity: iPadOS reports itself as a Mac in desktop mode, so `navigator`
 * sniffing would give an iPad every decision meant for macOS.
 */
export type HostPlatform = 'macos' | 'ios' | 'other';

const KNOWN = new Set<HostPlatform>(['macos', 'ios', 'other']);

const isHostPlatform = (value: string): value is HostPlatform => KNOWN.has(value as HostPlatform);

/**
 * Ask the shell which OS it was built for.
 *
 * Answers `'other'` when there is nobody to ask — a browser dev server with no
 * Tauri around it — or when the answer is a word this build does not know. Both
 * are the same fact from the composition root's point of view: this is not a
 * platform we have decided anything about, so it gets nothing that depends on
 * having decided.
 */
export async function readHostPlatform(): Promise<HostPlatform> {
  try {
    const platform = await invoke<string>('host_platform');
    return isHostPlatform(platform) ? platform : 'other';
  } catch {
    return 'other';
  }
}
