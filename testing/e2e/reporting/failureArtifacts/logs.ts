/**
 * Pure diagnostic-log bounding helpers, shared by the failure-artifact
 * collector. No filesystem, WebDriver, or process access — every function
 * takes bytes/strings and returns bytes, so the collector's size policy is
 * unit-testable in isolation.
 *
 * A truncated log keeps its TAIL (the most recent bytes), because the end of a
 * WebDriver/Appium log or page dump is where the failure lives. A short notice
 * is prepended so a reader knows bytes were dropped; the notice plus the kept
 * tail never exceed the cap.
 */

/** Per text log (webdriver.log, appium/WDA log, browser console). */
export const TEXT_LOG_MAX_BYTES = 2 * 1024 * 1024;

/** Per accessibility/page-source dump. */
export const PAGE_SOURCE_MAX_BYTES = 10 * 1024 * 1024;

/** Total per-attempt diagnostics, EXCLUDING opt-in native video. */
export const TOTAL_DIAGNOSTICS_MAX_BYTES = 50 * 1024 * 1024;

export interface TailTruncation {
  /** The bounded bytes to persist (`length <= maxBytes`). */
  readonly content: Buffer;
  readonly truncated: boolean;
  readonly originalBytes: number;
  /** Bytes of the original tail preserved (excludes the notice). */
  readonly keptBytes: number;
}

function toBuffer(input: string | Uint8Array): Buffer {
  if (typeof input === 'string') return Buffer.from(input, 'utf8');
  return Buffer.isBuffer(input) ? input : Buffer.from(input);
}

function assertCap(maxBytes: number): void {
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 0) {
    throw new Error(
      `Truncation cap must be a non-negative safe integer; received ${maxBytes}`,
    );
  }
}

/**
 * Cap `input` at `maxBytes`, preserving the tail. When the input fits, it is
 * returned verbatim (`truncated: false`). When it does not, the result is a
 * one-line notice followed by the final bytes of the input, sized so the whole
 * buffer is at most `maxBytes`. A cap too small for even the notice degrades to
 * a pure-tail slice so the hard cap always holds.
 */
export function truncateTail(
  input: string | Uint8Array,
  maxBytes: number,
): TailTruncation {
  assertCap(maxBytes);
  const buffer = toBuffer(input);
  const originalBytes = buffer.length;

  if (originalBytes <= maxBytes) {
    return {
      content: buffer,
      truncated: false,
      originalBytes,
      keptBytes: originalBytes,
    };
  }

  // The notice references only values known up front (originalBytes, maxBytes),
  // so its length is fixed before the tail is sized — no circular dependency.
  const notice = Buffer.from(
    `[crystal-e2e] original ${originalBytes} bytes exceeded the ${maxBytes}-byte cap; showing the tail\n`,
    'utf8',
  );

  if (notice.length >= maxBytes) {
    const tail = Buffer.from(buffer.subarray(originalBytes - maxBytes));
    return {
      content: tail,
      truncated: true,
      originalBytes,
      keptBytes: maxBytes,
    };
  }

  const keptBytes = maxBytes - notice.length;
  const tail = buffer.subarray(originalBytes - keptBytes);
  return {
    content: Buffer.concat([notice, tail]),
    truncated: true,
    originalBytes,
    keptBytes,
  };
}

/**
 * Running accumulator that enforces the per-attempt total budget across every
 * diagnostic file. Stateful but IO-free: the collector calls `fit` for text it
 * writes (truncating to whichever is smaller — the per-file cap or the budget
 * left) and `reserve` for binary/referenced bytes it cannot truncate. Opt-in
 * native video is never routed through here, so it stays outside the budget.
 */
export class DiagnosticBudget {
  private budgetRemaining: number;

  constructor(totalBudget: number = TOTAL_DIAGNOSTICS_MAX_BYTES) {
    assertCap(totalBudget);
    this.budgetRemaining = totalBudget;
  }

  get remaining(): number {
    return this.budgetRemaining;
  }

  /** Subtract untruncatable bytes (screenshots, referenced visual PNGs). */
  reserve(bytes: number): void {
    if (!Number.isFinite(bytes) || bytes < 0) return;
    this.budgetRemaining = Math.max(0, this.budgetRemaining - bytes);
  }

  /** Truncate text to `min(perFileCap, remaining)`, then debit what was kept. */
  fit(
    input: string | Uint8Array,
    perFileCap: number = TOTAL_DIAGNOSTICS_MAX_BYTES,
  ): TailTruncation {
    const cap = Math.min(perFileCap, Math.max(0, this.budgetRemaining));
    const result = truncateTail(input, cap);
    this.budgetRemaining = Math.max(
      0,
      this.budgetRemaining - result.content.length,
    );
    return result;
  }
}
