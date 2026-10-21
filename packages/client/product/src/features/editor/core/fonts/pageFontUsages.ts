import { scanDocFontUsages, type UsedFontUsage } from '@repo/engine/nodes';
import type { WorkspaceDoc, WorkspacePage } from '@repo/workspace';

/**
 * The fonts a page's text uses, for warming them as the file opens.
 *
 * Scanning reads every text body of the page, and on a large page that is
 * most of what opening it costs before the canvas can start: each body is
 * built from its stored form just to be read. What a page uses is a function
 * of the document's content, so this device keeps the last answer per page
 * together with the document revision it was read from
 * (`WorkspaceDoc.getRevision`, a content identity of the whole effective
 * state) and reuses it only while the revision is the same. Any edit, local
 * or remote, moves the revision, and the next open scans again.
 *
 * Validity: exact revision equality. Capacity: the last
 * {@link PAGES_KEPT} pages, each answer at most {@link MAX_ENTRY_CHARS}
 * characters (a larger one is simply not kept). Storage that is unavailable
 * or corrupt only means a scan.
 */
const STORAGE_KEY = 'crystal:page-font-usages';
const PAGES_KEPT = 16;
const MAX_ENTRY_CHARS = 256 * 1024;

interface KeptUsages {
  readonly revision: string;
  readonly usages: readonly UsedFontUsage[];
}

export function pageFontUsages(
  doc: WorkspaceDoc,
  page: WorkspacePage,
): readonly UsedFontUsage[] {
  const key = JSON.stringify([doc.id, page.id]);
  const revision = doc.getRevision();
  const kept = readKept()[key];
  if (kept?.revision === revision && isUsageList(kept.usages))
    return kept.usages;
  const usages = scanDocFontUsages(page.sceneGraph);
  keep(key, { revision, usages });
  return usages;
}

function readKept(): Record<string, KeptUsages | undefined> {
  try {
    const parsed: unknown = JSON.parse(
      globalThis.localStorage?.getItem(STORAGE_KEY) ?? '{}',
    );
    return parsed !== null && typeof parsed === 'object'
      ? (parsed as Record<string, KeptUsages | undefined>)
      : {};
  } catch {
    return {};
  }
}

function keep(key: string, entry: KeptUsages): void {
  try {
    if (JSON.stringify(entry).length > MAX_ENTRY_CHARS) return;
    const kept = readKept();
    delete kept[key];
    const entries = Object.entries(kept).slice(-(PAGES_KEPT - 1));
    entries.push([key, entry]);
    globalThis.localStorage?.setItem(
      STORAGE_KEY,
      JSON.stringify(Object.fromEntries(entries)),
    );
  } catch {
    // Not kept: the next open scans the page again.
  }
}

function isUsageList(value: unknown): value is readonly UsedFontUsage[] {
  return (
    Array.isArray(value) &&
    value.every(
      (usage: unknown) =>
        usage !== null &&
        typeof usage === 'object' &&
        typeof (usage as UsedFontUsage).family === 'string' &&
        typeof (usage as UsedFontUsage).weight === 'number' &&
        typeof (usage as UsedFontUsage).italic === 'boolean' &&
        Array.isArray((usage as UsedFontUsage).codepoints) &&
        (usage as UsedFontUsage).codepoints.every(
          (codepoint) => Number.isInteger(codepoint),
        ),
    )
  );
}
