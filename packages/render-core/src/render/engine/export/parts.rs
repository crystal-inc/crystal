//! A picture larger than one graphics surface, painted in parts.
//!
//! A surface holds at most [`EXPORT_SURFACE_PX`] a side: larger textures are not
//! certain to exist on every graphics chip, and one of that size already takes
//! 64 MiB. A picture that fits is one part. A larger one is cut into bands of
//! rows, and a wide one into columns too. The parts of a band are painted one
//! after another into a surface each, read back, and the band goes to the row
//! encoder (`rows`) before the next one is painted. So an export holds one
//! surface and one band, however tall the picture is.
//!
//! WHY NO PART SHOWS WHERE IT ENDS. Every part is painted with the same matrix,
//! moved by whole pixels, so edges, glyphs and gradients land on the same pixels
//! as in one piece. A background blur reads what is painted around it: a part's
//! surface is larger by the `margin` those filters read (the rule the canvas's
//! tiles follow), and only its middle goes into the picture. Parts start at
//! multiples of [`PART_STEP`], the period of Skia's dither pattern and the height
//! of a row of JPEG blocks.

use skia_safe::{IRect, Rect};

/// The longest side of one export surface.
pub(super) const EXPORT_SURFACE_PX: i32 = 4096;
/// The RGBA byte count must fit in a wasm32 usize.
const MAX_EXPORT_PIXELS: i64 = (1 << 30) - 1;
/// Keep the PNG row buffers and the smallest band bounded.
const MAX_PNG_PX: i32 = 262_144;
/// The longest side libjpeg, and so most programs, can open.
const MAX_JPEG_PX: i32 = 65_500;

const PART_STEP: i32 = 16;
/// Where on its surface a part ends at the latest. A graphics chip may place an edge
/// or a clip in 16-bit numbers: beyond 2,048 pixels they are up to a pixel off, and
/// the last column of a full surface can stay unpainted. A neighbour starts exact, so
/// the border would show. This also bounds what one step paints.
const MAX_PART_END_PX: i32 = 2048;
/// The least a part gives of the picture, whatever its margin.
const MIN_PART_PX: i32 = 512;
/// The most memory a band may take before it is encoded.
const MAX_BAND_BYTES: i32 = 64 * 1024 * 1024;
/// The widest margin. A wider blur reads the edge of the surface instead, far
/// out in its tail.
const MAX_MARGIN_PX: i32 = 1536;

/// Whether a picture of this size can be exported in `format`.
pub(super) fn exportable(format: u32, (width, height): (i32, i32)) -> bool {
    width > 0
        && height > 0
        && i64::from(width) * i64::from(height) <= MAX_EXPORT_PIXELS
        && (format != super::EXPORT_FORMAT_PNG || width.max(height) <= MAX_PNG_PX)
        && (format != super::EXPORT_FORMAT_JPEG || width.max(height) <= MAX_JPEG_PX)
}

#[cfg(not(test))]
const fn surface_px() -> i32 {
    EXPORT_SURFACE_PX
}
#[cfg(test)]
use tests::surface_px;

/// Whether a picture of this size is painted in one piece.
pub(super) fn fits_one_surface((width, height): (i32, i32)) -> bool {
    width.max(height) <= surface_px()
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) struct ExportPart {
    /// The pixels of the picture this part gives.
    pub inner: IRect,
    /// The pixels its surface holds: `inner` and the margin around it.
    pub surface: IRect,
}

/// The parts of one picture, in the order they are painted, and the one it is at.
#[derive(Clone, Debug)]
pub(super) struct ExportParts {
    picture: (i32, i32),
    margin: i32,
    part: (i32, i32),
    column: i32,
    row: i32,
}

impl ExportParts {
    /// `reach`: how many pixels around it a filter of the picture reads.
    pub(super) fn new(picture: (i32, i32), reach: f32) -> Self {
        let mut parts = Self {
            picture,
            margin: 0,
            part: picture,
            column: 0,
            row: 0,
        };
        if fits_one_surface(picture) {
            return parts;
        }
        // An unmeasured reach is an infinite one.
        let reach = reach.min(MAX_MARGIN_PX as f32).max(0.0).ceil() as i32;
        parts.margin = (reach + PART_STEP - 1) / PART_STEP * PART_STEP;
        let inner = (MAX_PART_END_PX - parts.margin)
            .max(MIN_PART_PX)
            .min(surface_px() - 2 * parts.margin);
        let rows = (MAX_BAND_BYTES / 4 / picture.0).max(PART_STEP);
        let down = |pixels: i32| pixels / PART_STEP * PART_STEP;
        parts.part = (
            if picture.0 <= surface_px() {
                picture.0
            } else {
                inner
            },
            down(inner.min(rows)),
        );
        parts
    }

    pub(super) fn picture(&self) -> (i32, i32) {
        self.picture
    }

    pub(super) fn is_whole(&self) -> bool {
        self.part == self.picture
    }

    /// What has to be painted for the current part when effects carry pixels
    /// `carried` far; `None` for everything.
    pub(super) fn view(&self, carried: f32) -> Option<Rect> {
        let reach = carried + 1.0;
        (!self.is_whole() && reach.is_finite())
            .then(|| Rect::from(self.current().surface).with_outset((reach, reach)))
    }

    /// The part to paint now.
    pub(super) fn current(&self) -> ExportPart {
        let (left, top) = (self.column * self.part.0, self.row * self.part.1);
        let inner = IRect::new(
            left,
            top,
            (left + self.part.0).min(self.picture.0),
            (top + self.part.1).min(self.picture.1),
        );
        let surface = IRect::new(
            (inner.left - self.margin).max(0),
            (inner.top - self.margin).max(0),
            (inner.right + self.margin).min(self.picture.0),
            (inner.bottom + self.margin).min(self.picture.1),
        );
        ExportPart { inner, surface }
    }

    /// Whether the current part starts, and whether it completes, a band.
    pub(super) fn starts_band(&self) -> bool {
        self.column == 0
    }

    pub(super) fn ends_band(&self) -> bool {
        self.current().inner.right == self.picture.0
    }

    /// Go to the next part; `false` when the picture is complete.
    pub(super) fn advance(&mut self) -> bool {
        if self.ends_band() {
            self.column = 0;
            self.row += 1;
        } else {
            self.column += 1;
        }
        self.row * self.part.1 < self.picture.1
    }
}

#[cfg(test)]
pub(super) mod tests {
    use super::*;
    use skia_safe::Contains;

    std::thread_local! {
        static SURFACE_PX: std::cell::Cell<i32> = const { std::cell::Cell::new(EXPORT_SURFACE_PX) };
    }
    pub(super) fn surface_px() -> i32 {
        SURFACE_PX.get()
    }
    /// Run `export` with surfaces of `side` pixels, so that a small picture is in parts.
    pub(in super::super) fn with_surface_px<T>(side: i32, export: impl FnOnce() -> T) -> T {
        SURFACE_PX.set(side);
        let out = export();
        SURFACE_PX.set(EXPORT_SURFACE_PX);
        out
    }

    fn all(picture: (i32, i32), reach: f32) -> Vec<ExportPart> {
        let mut parts = ExportParts::new(picture, reach);
        let mut out = vec![parts.current()];
        while parts.advance() {
            out.push(parts.current());
        }
        out
    }

    #[test]
    fn a_picture_that_fits_is_one_part_without_a_margin() {
        for picture in [(1, 1), (1440, 2200), (4096, 4096)] {
            let whole = IRect::from_wh(picture.0, picture.1);
            assert_eq!(
                all(picture, 900.0),
                [ExportPart {
                    inner: whole,
                    surface: whole
                }]
            );
        }
    }

    #[test]
    fn the_parts_cover_every_pixel_once_and_stay_within_the_limits() {
        for picture in [
            (2880, 4400),
            (4097, 10),
            (10, 4097),
            (9000, 9001),
            (65_500, 700),
            (3, 1_000_000),
            (4_000_000, 5),
        ] {
            for reach in [0.0, 40.5, 700.0, f32::INFINITY] {
                let parts = all(picture, reach);
                let mut covered = 0;
                let mut at = (0, 0);
                for ExportPart { inner, surface } in &parts {
                    assert_eq!((inner.left, inner.top), at, "{picture:?} {reach}");
                    assert_eq!((surface.left % PART_STEP, surface.top % PART_STEP), (0, 0));
                    assert!(fits_one_surface((surface.width(), surface.height())));
                    assert!(surface.contains(inner));
                    assert!(inner.bottom - surface.top <= 2048);
                    // One column has no neighbour to differ from.
                    assert!(picture.0 <= 4096 || inner.right - surface.left <= 2048);
                    let room = reach.min(1536.0) as i32;
                    assert!(surface.top == 0 || inner.top - surface.top >= room);
                    assert!(
                        surface.right == picture.0 || surface.right - inner.right >= room,
                        "{picture:?} {reach}"
                    );
                    assert!(
                        i64::from(picture.0) * i64::from(inner.height()) * 4
                            <= i64::from(MAX_BAND_BYTES).max(i64::from(picture.0) * 64)
                    );
                    covered += i64::from(inner.width()) * i64::from(inner.height());
                    at = if inner.right == picture.0 {
                        (0, inner.bottom)
                    } else {
                        (inner.right, inner.top)
                    };
                }
                assert_eq!(covered, i64::from(picture.0) * i64::from(picture.1));
                assert_eq!(at, (0, picture.1));
            }
        }
    }

    #[test]
    fn png_fits_the_row_and_frame_counters_on_wasm32() {
        use super::super::EXPORT_FORMAT_PNG;
        assert!(exportable(EXPORT_FORMAT_PNG, (32_768, 32_767)));
        assert!(!exportable(EXPORT_FORMAT_PNG, (32_768, 32_768)));
    }

    #[test]
    fn png_limits_both_sides_even_when_the_picture_has_few_pixels() {
        use super::super::EXPORT_FORMAT_PNG;
        assert!(exportable(EXPORT_FORMAT_PNG, (262_144, 1)));
        assert!(!exportable(EXPORT_FORMAT_PNG, (262_145, 1)));
        assert!(!exportable(EXPORT_FORMAT_PNG, (1, 262_145)));
    }

    #[test]
    fn only_a_format_or_the_size_of_the_file_ends_an_export() {
        use super::super::{EXPORT_FORMAT_JPEG, EXPORT_FORMAT_PNG};
        assert!(exportable(EXPORT_FORMAT_PNG, (2880, 4400)));
        assert!(exportable(EXPORT_FORMAT_JPEG, (1440, 65_500)));
        assert!(!exportable(EXPORT_FORMAT_JPEG, (1440, 65_501)));
        assert!(exportable(EXPORT_FORMAT_PNG, (1440, 65_536)));
        assert!(!exportable(EXPORT_FORMAT_PNG, (1_000_000, 1_000_000)));
        assert!(!exportable(EXPORT_FORMAT_PNG, (0, 10)));
    }
}
