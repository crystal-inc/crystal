// Re-finding a literal after the code moved.
//
// A binding names a literal by where it was when the contract was agreed.
// Code changes around it — lines are inserted, the value itself is edited,
// another value on the same line is edited — so the anchor is the SHAPE of
// its line with every literal masked out, plus which literal of that line it
// is. The same line of code with different values in it is the same line.

import { scanLiterals, type Literal } from './literals';
import type { LiteralRef } from './derive';

const MASK = '␠';

/** A line of code with every literal in it masked. */
function lineShape(file: string, context: string): string {
  const lits = scanLiterals(file, context).sort((a, b) => b.start - a.start);
  let out = context;
  for (const l of lits)
    out =
      out.slice(0, l.start - (l.quote ? 1 : 0)) +
      MASK +
      out.slice(l.end + (l.quote ? 1 : 0) + l.unit.length);
  return out;
}

/** Literals of a set of source texts, scanned once per text. */
export class LiteralIndex {
  private readonly scanned = new Map<string, Literal[]>();
  private readonly texts: ReadonlyMap<string, string>;

  constructor(texts: ReadonlyMap<string, string>) {
    this.texts = texts;
  }

  literalsOf(file: string): Literal[] {
    let lits = this.scanned.get(file);
    if (!lits) {
      const text = this.texts.get(file);
      lits = text === undefined ? [] : scanLiterals(file, text);
      this.scanned.set(file, lits);
    }
    return lits;
  }

  /** Which literal of its line `l` is (0 = the first), in these texts. */
  ordinal(l: Pick<Literal, 'file' | 'line' | 'start'>): number {
    return this.literalsOf(l.file)
      .filter((x) => x.line === l.line)
      .sort((a, b) => a.start - b.start)
      .findIndex((x) => x.start === l.start);
  }

  /** The literal a reference names in THESE texts, or null if it is gone. */
  relocate(ref: LiteralRef): Literal | null {
    const lits = this.literalsOf(ref.file);
    const shape = lineShape(ref.file, ref.context);
    const sameLine = (l: Literal) =>
      l.kind === ref.kind && lineShape(l.file, l.context) === shape;
    if (ref.ordinal !== undefined) {
      const at = lits.filter(
        (l) => sameLine(l) && this.ordinal(l) === ref.ordinal,
      );
      const best = at.sort(
        (a, b) => Math.abs(a.line - ref.line) - Math.abs(b.line - ref.line),
      )[0];
      if (best) return best;
    }
    // a contract written without ordinals: the literal's own value masked only
    const own = (context: string, raw: string) => context.replace(raw, MASK);
    const exact = lits.find(
      (l) => l.line === ref.line && l.col === ref.col && l.kind === ref.kind,
    );
    if (exact && own(exact.context, exact.raw) === own(ref.context, ref.raw))
      return exact;
    const same = lits.filter(
      (l) =>
        l.kind === ref.kind &&
        own(l.context, l.raw) === own(ref.context, ref.raw),
    );
    return (
      same.sort(
        (a, b) => Math.abs(a.line - ref.line) - Math.abs(b.line - ref.line),
      )[0] ?? null
    );
  }
}
