import {
  fontTupleKey,
  hasComponent,
  scanTextNodeFontUsages,
  type BaseNode,
  type UsedFont,
  type UsedFontUsage,
} from '@repo/engine/nodes';
import type { CacheScope } from '@repo/shared';

interface FontDemand extends UsedFont {
  contributors: number;
  readonly codepoints: Map<number, number>;
}

/** Observer-owned derived index. Invalidate each changed/deleted node from the
 * scene journal; disposal uses the observer's scope. Bounded by live text-node
 * font/codepoint contributions. Retains no scene nodes, Yjs fragments or PM JSON.
 */
export function createDocumentFontDemand(scope: CacheScope) {
  const nodes = scope.map<string, readonly UsedFontUsage[]>();
  const fonts = scope.map<string, FontDemand>();
  const read = (font: FontDemand): UsedFontUsage => ({
    family: font.family,
    weight: font.weight,
    italic: font.italic,
    codepoints: [...font.codepoints.keys()],
  });
  return {
    replace(id: string, node: BaseNode | undefined): boolean {
      const isText = node !== undefined && hasComponent(node, 'text');
      const next = isText ? scanTextNodeFontUsages(node) : [];
      for (const old of nodes.get(id) ?? []) {
        const key = fontTupleKey(old.family, old.weight, old.italic);
        const font = fonts.get(key)!;
        if (--font.contributors === 0) {
          fonts.delete(key);
          continue;
        }
        for (const codepoint of old.codepoints) {
          const count = font.codepoints.get(codepoint)! - 1;
          if (count === 0) font.codepoints.delete(codepoint);
          else font.codepoints.set(codepoint, count);
        }
      }
      nodes.delete(id);
      if (next.length) nodes.set(id, next);
      for (const usage of next) {
        const key = fontTupleKey(usage.family, usage.weight, usage.italic);
        let font = fonts.get(key);
        if (!font) {
          font = {
            family: usage.family,
            weight: usage.weight,
            italic: usage.italic,
            contributors: 0,
            codepoints: new Map(),
          };
          fonts.set(key, font);
        }
        font.contributors++;
        for (const codepoint of usage.codepoints)
          font.codepoints.set(
            codepoint,
            (font.codepoints.get(codepoint) ?? 0) + 1,
          );
      }
      return isText;
    },
    get(key: string): UsedFontUsage | undefined {
      const font = fonts.get(key);
      return font && read(font);
    },
    *values(): IterableIterator<UsedFontUsage> {
      for (const font of fonts.values()) yield read(font);
    },
  };
}
