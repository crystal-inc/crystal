/**
 * AtlasPageAllocator — simple row-based variable-rect packer for SDF atlas
 * pages, matching the `msdf-bmfont-xml` convention.
 *
 * Each glyph is placed left-to-right along the current row. The row's
 * height equals the tallest glyph placed in it so far. When the next glyph
 * would exceed the page width, a new row starts (below the current row's
 * bottom plus `padding`). When a new row would exceed the page height, a
 * new page is opened and the cursor resets.
 *
 * Padding between cells exists so SDF distance values bleeding across cell
 * boundaries (msdfgen pads each output by `pxRange/2`; bilinear sampling
 * at the cell edge can still pick up adjacent-cell pixels) don't cross-
 * contaminate neighbors. Default 1 pixel — enough to keep the GPU sampler
 * isolated even with mip filtering, cheap on space.
 *
 * Not a state-of-the-art packer (no skyline, no rotation, no defragment) —
 * just enough to handle one bake's glyphs in roughly insertion order. The
 * caller controls insertion order (sdfFontBuilder walks slices then
 * codepoints), so consistent ordering keeps the layout stable across re-
 * bakes that share a glyph set.
 */
export interface AtlasCellRect {
  pageIndex: number;
  x: number;
  y: number;
  width: number;
  height: number;
}

interface AtlasPageAllocatorOptions {
  /** Page width in pixels, e.g. 2048. */
  pageWidth: number;
  /** Page height in pixels, e.g. 2048. */
  pageHeight: number;
  /**
   * Pixels of padding inserted between adjacent cells (both horizontally
   * and vertically). Defaults to 1 — enough to stop SDF distance bleed
   * across cell borders from cross-contaminating neighbors under bilinear
   * sampling, while staying cheap on atlas real estate.
   */
  padding?: number;
}

export class AtlasPageAllocator {
  private readonly pageWidth: number;
  private readonly pageHeight: number;
  private readonly padding: number;
  private currentPage = 0;
  private cursorX = 0;
  private cursorY = 0;
  private rowHeight = 0;

  constructor(opts: AtlasPageAllocatorOptions) {
    if (opts.pageWidth <= 0 || opts.pageHeight <= 0) {
      throw new Error(
        `AtlasPageAllocator: page size must be positive (got ${opts.pageWidth}×${opts.pageHeight})`,
      );
    }
    this.pageWidth = opts.pageWidth;
    this.pageHeight = opts.pageHeight;
    this.padding = opts.padding ?? 1;
  }

  /**
   * Allocate a rect of the given dimensions. Advances the cursor; may flip
   * to a new row or open a new page. Throws when a single glyph is larger
   * than the page itself (caller programming error — page size must be
   * chosen to fit the biggest expected glyph).
   */
  allocCell(width: number, height: number): AtlasCellRect {
    if (width <= 0 || height <= 0) {
      throw new Error(`AtlasPageAllocator: cell size must be positive (got ${width}×${height})`);
    }
    if (width > this.pageWidth || height > this.pageHeight) {
      throw new Error(
        `AtlasPageAllocator: glyph ${width}×${height} exceeds page ${this.pageWidth}×${this.pageHeight}`,
      );
    }
    // Wrap horizontally to a new row when the next glyph would overflow.
    if (this.cursorX + width > this.pageWidth) {
      this.cursorY += this.rowHeight + this.padding;
      this.cursorX = 0;
      this.rowHeight = 0;
    }
    // If the row's top + glyph height would overflow the page, open a new page.
    if (this.cursorY + height > this.pageHeight) {
      this.currentPage++;
      this.cursorX = 0;
      this.cursorY = 0;
      this.rowHeight = 0;
    }
    const rect: AtlasCellRect = {
      pageIndex: this.currentPage,
      x: this.cursorX,
      y: this.cursorY,
      width,
      height,
    };
    this.cursorX += width + this.padding;
    if (height > this.rowHeight) this.rowHeight = height;
    return rect;
  }

  /** Number of pages the allocator has touched so far (1-indexed). */
  get pageCount(): number {
    return this.currentPage + 1;
  }

  /**
   * Close the current page and seek to a fresh page on the next `allocCell`.
   * Used by the static-MSDF seeding path where page 0 is owned by an
   * externally-built atlas (Cache.set'd BitmapFont) whose layout the
   * allocator can't reproduce — after `seekToNextPage()` the allocator's
   * first allocation lands on its own page 1, leaving the static page 0
   * untouched.
   */
  seekToNextPage(): void {
    this.currentPage++;
    this.cursorX = 0;
    this.cursorY = 0;
    this.rowHeight = 0;
  }

  /**
   * Capture the cursor state so a speculative batch of `allocCell` calls can be
   * rolled back if a later step fails. `allocCell` advances the cursor (and may
   * open pages) eagerly; the incremental-append path plans all cells up front,
   * then blits — if the blit can't complete it `restore()`s to undo the cursor
   * advance, otherwise the consumed-but-unused cells leak and a retry packs
   * different positions over them.
   */
  snapshot(): AtlasAllocatorState {
    return {
      currentPage: this.currentPage,
      cursorX: this.cursorX,
      cursorY: this.cursorY,
      rowHeight: this.rowHeight,
    };
  }

  /** Roll the cursor back to a previously captured {@link snapshot}. */
  restore(state: AtlasAllocatorState): void {
    this.currentPage = state.currentPage;
    this.cursorX = state.cursorX;
    this.cursorY = state.cursorY;
    this.rowHeight = state.rowHeight;
  }
}

export interface AtlasAllocatorState {
  currentPage: number;
  cursorX: number;
  cursorY: number;
  rowHeight: number;
}
