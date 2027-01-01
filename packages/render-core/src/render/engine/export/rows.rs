//! Writes a picture into its file a few rows at a time, so that neither the whole
//! picture nor one long step is needed to pack it.

use std::cell::RefCell;
use std::io::{self, Write};
use std::rc::Rc;

use skia_safe::{AlphaType, ColorType, ImageInfo, Pixmap};

use super::{EXPORT_FORMAT_JPEG, EXPORT_FORMAT_PNG, EXPORT_FORMAT_RGBA};
use crate::render::Clock;

/// Rows packed between two looks at the clock: the height of a row of JPEG blocks.
const ROWS_PER_STEP: usize = 16;
/// The largest file an export may become. It is held in memory until it is saved.
const MAX_FILE_BYTES: usize = 256 * 1024 * 1024;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) enum RowError {
    /// The file would pass [`MAX_FILE_BYTES`].
    TooLarge,
    Encoder,
}

/// The file so far. The PNG writer owns its sink, so the job keeps a second hand on it.
#[derive(Clone, Default)]
struct File(Rc<RefCell<FileData>>);

#[derive(Default)]
struct FileData {
    bytes: Vec<u8>,
    // The PNG writer can make its last writes on drop, without returning the error.
    error: Option<RowError>,
}

impl File {
    fn error(&self) -> RowError {
        self.0.borrow().error.unwrap_or(RowError::Encoder)
    }

    fn append(&self, bytes: &[u8]) -> Result<(), RowError> {
        let mut file = self.0.borrow_mut();
        if let Some(error) = file.error {
            return Err(error);
        }
        if bytes.len() > MAX_FILE_BYTES - file.bytes.len() {
            file.error = Some(RowError::TooLarge);
            return Err(RowError::TooLarge);
        }
        if file.bytes.try_reserve(bytes.len()).is_err() {
            file.error = Some(RowError::Encoder);
            return Err(RowError::Encoder);
        }
        file.bytes.extend_from_slice(bytes);
        Ok(())
    }
}

impl Write for File {
    fn write(&mut self, bytes: &[u8]) -> io::Result<usize> {
        self.append(bytes)
            .map(|()| bytes.len())
            .map_err(|_| io::ErrorKind::OutOfMemory.into())
    }

    fn flush(&mut self) -> io::Result<()> {
        Ok(())
    }
}

enum Packer {
    Png(Box<png::StreamWriter<'static, File>>),
    Jpeg { quality: u8, strips: usize },
    Raw,
}

pub(super) struct RowEncoder {
    file: File,
    size: (i32, i32),
    packer: Packer,
    /// The rows being packed, premultiplied RGBA, and how much of them is packed.
    band: Vec<u8>,
    packed: usize,
}

impl RowEncoder {
    /// An encoder for a picture of `size`; `None` for a format it cannot have.
    pub(super) fn new(format: u32, quality: u32, size: (i32, i32)) -> Option<Self> {
        if !super::parts::exportable(format, size) {
            return None;
        }
        let file = File::default();
        let packer = match format {
            EXPORT_FORMAT_PNG => {
                let mut encoder = png::Encoder::new(
                    file.clone(),
                    u32::try_from(size.0).ok()?,
                    u32::try_from(size.1).ok()?,
                );
                encoder.set_color(png::ColorType::Rgba);
                encoder.set_depth(png::BitDepth::Eight);
                Packer::Png(Box::new(
                    encoder.write_header().ok()?.into_stream_writer().ok()?,
                ))
            }
            EXPORT_FORMAT_JPEG => Packer::Jpeg {
                quality: quality.clamp(1, 100) as u8,
                strips: 0,
            },
            EXPORT_FORMAT_RGBA => Packer::Raw,
            _ => return None,
        };
        Some(Self {
            file,
            size,
            packer,
            band: Vec::new(),
            packed: 0,
        })
    }

    /// Room for the next `rows` rows of the picture, premultiplied RGBA, for the
    /// caller to fill before it packs them. All but the last band hold a multiple
    /// of [`ROWS_PER_STEP`].
    pub(super) fn band(&mut self, rows: i32) -> Option<&mut [u8]> {
        let bytes = self.row_bytes() * usize::try_from(rows).ok()?;
        if self.band.len() != bytes {
            self.band.clear();
            self.band.try_reserve_exact(bytes).ok()?;
            self.band.resize(bytes, 0);
        }
        Some(&mut self.band)
    }

    /// Pack the band until the deadline; whether all of it is packed.
    pub(super) fn pack(&mut self, deadline_ms: f64, clock: &impl Clock) -> Result<bool, RowError> {
        let mut band = std::mem::take(&mut self.band);
        let step = self.row_bytes() * ROWS_PER_STEP;
        let mut result = Ok(true);
        while self.packed < band.len() {
            let end = (self.packed + step).min(band.len());
            if let Err(error) = self.push(&mut band[self.packed..end]) {
                result = Err(error);
                break;
            }
            self.packed = end;
            if end < band.len() && clock.now_ms() >= deadline_ms {
                result = Ok(false);
                break;
            }
        }
        if result == Ok(true) {
            self.packed = 0;
        }
        self.band = band;
        result
    }

    fn row_bytes(&self) -> usize {
        self.size.0 as usize * 4
    }

    /// The next rows of the picture. They are straightened in place.
    fn push(&mut self, rows: &mut [u8]) -> Result<(), RowError> {
        match &mut self.packer {
            Packer::Png(writer) => {
                unpremultiply(rows, self.size.0).ok_or(RowError::Encoder)?;
                writer.write_all(rows).map_err(|_| self.file.error())
            }
            Packer::Jpeg { quality, strips } => {
                let strip = jpeg_strip(rows, self.size.0, *quality).ok_or(RowError::Encoder)?;
                let (head, data) = jpeg_scan(&strip).ok_or(RowError::Encoder)?;
                if *strips == 0 {
                    let mut head = head.to_vec();
                    set_jpeg_height(&mut head, self.size.1).ok_or(RowError::Encoder)?;
                    self.file.append(&head)?;
                } else {
                    self.file
                        .append(&[0xff, 0xd0 + ((*strips - 1) % 8) as u8])?;
                }
                *strips += 1;
                self.file.append(data)
            }
            Packer::Raw => {
                unpremultiply(rows, self.size.0).ok_or(RowError::Encoder)?;
                self.file.append(rows)
            }
        }
    }

    /// The finished file.
    pub(super) fn finish(self) -> Result<Vec<u8>, RowError> {
        match self.packer {
            Packer::Png(writer) => writer.finish().map_err(|_| self.file.error())?,
            Packer::Jpeg { .. } => self.file.append(&[0xff, 0xd9])?,
            Packer::Raw => {}
        }
        let file = self.file.0.take();
        match file.error {
            Some(error) => Err(error),
            None => Ok(file.bytes),
        }
    }
}

/// PNG and raw pixels carry straight colour. Skia converts, as its own encoder does.
fn unpremultiply(rows: &mut [u8], width: i32) -> Option<()> {
    let row_bytes = usize::try_from(width).ok()? * 4;
    let height = i32::try_from(rows.len() / row_bytes).ok()?;
    let info = |alpha| ImageInfo::new((width, height), ColorType::RGBA8888, alpha, None);
    let mut premultiplied = rows.to_vec();
    Pixmap::new(&info(AlphaType::Premul), &mut premultiplied, row_bytes)?
        .read_pixels(&info(AlphaType::Unpremul), rows, row_bytes, (0, 0))
        .then_some(())
}

/// One row of blocks as a JPEG of its own. With the fixed code tables every strip
/// has the same head, and with a restart interval of one row its data stands alone:
/// a picture is the head once and the data of its strips, a restart marker between
/// each two.
fn jpeg_strip(rows: &[u8], width: i32, quality: u8) -> Option<Vec<u8>> {
    let width = u16::try_from(width).ok()?;
    let height = u16::try_from(rows.len() / (usize::from(width) * 4)).ok()?;
    let mut strip = Vec::new();
    let mut encoder = jpeg_encoder::Encoder::new(&mut strip, quality);
    encoder.set_sampling_factor(jpeg_encoder::SamplingFactor::F_2_2);
    encoder.set_chroma_subsampling_method(jpeg_encoder::ChromaSubsamplingMethod::Average);
    encoder.set_restart_interval(width.div_ceil(ROWS_PER_STEP as u16));
    encoder
        .encode(rows, width, height, jpeg_encoder::ColorType::Rgba)
        .ok()?;
    Some(strip)
}

/// Where each segment before the data of a JPEG starts, with its marker.
fn jpeg_segments(jpeg: &[u8]) -> impl Iterator<Item = (u8, usize, usize)> + '_ {
    let mut at = 2;
    std::iter::from_fn(move || {
        let head = jpeg.get(at..at + 4)?;
        let start = at;
        at += 2 + usize::from(u16::from_be_bytes([head[2], head[3]]));
        Some((head[1], start, at))
    })
}

/// A strip's head, up to and with the start of its scan, and the scan's data.
fn jpeg_scan(jpeg: &[u8]) -> Option<(&[u8], &[u8])> {
    let (_, _, scan) = jpeg_segments(jpeg).find(|(marker, ..)| *marker == 0xda)?;
    let data = jpeg.get(scan..)?.strip_suffix(&[0xff, 0xd9])?;
    Some((&jpeg[..scan], data))
}

fn set_jpeg_height(head: &mut [u8], height: i32) -> Option<()> {
    let height = u16::try_from(height).ok()?;
    let (_, frame, _) = jpeg_segments(head).find(|(marker, ..)| *marker == 0xc0)?;
    head.get_mut(frame + 5..frame + 7)?
        .copy_from_slice(&height.to_be_bytes());
    Some(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use skia_safe::{Data, Image};

    struct NoTime;
    impl Clock for NoTime {
        fn now_ms(&self) -> f64 {
            1.0
        }
    }

    /// Colour and transparency that change along both axes, premultiplied.
    fn picture((width, height): (i32, i32), opaque: bool) -> Vec<u8> {
        (0..height)
            .flat_map(|y| {
                (0..width).flat_map(move |x| {
                    let alpha = if opaque { 255 } else { (x * 3 + y) % 256 };
                    let part = |value: i32| (value % 256 * alpha / 255) as u8;
                    [part(x * 2), part(y * 5), part(x + y), alpha as u8]
                })
            })
            .collect()
    }

    fn file(format: u32, size: (i32, i32), pixels: &[u8]) -> Vec<u8> {
        let mut encoder = RowEncoder::new(format, 90, size).expect("a format it knows");
        for rows in pixels.chunks(size.0 as usize * 4 * ROWS_PER_STEP * 2) {
            let band = encoder.band((rows.len() / (size.0 as usize * 4)) as i32);
            band.expect("room").copy_from_slice(rows);
            // A spent deadline still packs some rows each time.
            while encoder.pack(0.0, &NoTime) != Ok(true) {}
        }
        encoder.finish().expect("a file")
    }

    fn pixels_of(file: &[u8], size: (i32, i32), alpha: AlphaType) -> Vec<u8> {
        let image = Image::from_encoded(Data::new_copy(file)).expect("a readable file");
        assert_eq!((image.width(), image.height()), size);
        let info = ImageInfo::new(size, ColorType::RGBA8888, alpha, None);
        let mut out = vec![0; (size.0 * size.1 * 4) as usize];
        assert!(image.read_pixels(
            &info,
            &mut out,
            size.0 as usize * 4,
            (0, 0),
            skia_safe::image::CachingHint::Disallow
        ));
        out
    }

    fn whole(size: (i32, i32), pixels: &[u8]) -> Image {
        skia_safe::images::raster_from_data(
            &ImageInfo::new(size, ColorType::RGBA8888, AlphaType::Premul, None),
            Data::new_copy(pixels),
            size.0 as usize * 4,
        )
        .expect("an image")
    }

    #[test]
    fn a_png_written_in_rows_holds_the_pixels_of_one_written_whole() {
        for size in [(1, 1), (90, 16), (131, 87)] {
            let pixels = picture(size, false);
            let skia = super::super::encoded::encode_export(
                &whole(size, &pixels),
                None,
                EXPORT_FORMAT_PNG,
                100,
            )
            .expect("whole");
            let rows = file(EXPORT_FORMAT_PNG, size, &pixels);
            let straight = pixels_of(&skia, size, AlphaType::Unpremul);
            assert!(pixels_of(&rows, size, AlphaType::Unpremul) == straight);
            assert!(file(EXPORT_FORMAT_RGBA, size, &pixels) == straight);
        }
    }

    #[test]
    fn a_jpeg_written_in_rows_is_one_picture_like_the_one_written_whole() {
        for size in [(1, 1), (90, 16), (131, 87), (40, 400)] {
            let pixels = picture(size, true);
            let skia = super::super::encoded::encode_export(
                &whole(size, &pixels),
                None,
                EXPORT_FORMAT_JPEG,
                90,
            )
            .expect("whole");
            let rows = file(EXPORT_FORMAT_JPEG, size, &pixels);
            let (rows, skia) = (
                pixels_of(&rows, size, AlphaType::Premul),
                pixels_of(&skia, size, AlphaType::Premul),
            );
            let off = |a: &[u8], b: &[u8]| {
                a.iter()
                    .zip(b)
                    .map(|(a, b)| u64::from(a.abs_diff(*b)))
                    .sum::<u64>() as f64
                    / a.len() as f64
            };
            let (between, loss) = (off(&rows, &skia), off(&skia, &pixels));
            assert!(
                off(&rows, &pixels) <= loss * 1.1 + 0.3,
                "{size:?}: {between} apart, {loss} lost by the whole one"
            );
        }
    }

    #[test]
    fn a_refused_write_prevents_returning_a_partial_png() {
        let mut encoder = RowEncoder::new(EXPORT_FORMAT_PNG, 90, (1, 1)).unwrap();
        encoder.push(&mut [0; 4]).unwrap();
        let mut sink = encoder.file.clone();
        assert!(sink.write(&vec![0; MAX_FILE_BYTES + 1]).is_err());
        assert_eq!(encoder.finish(), Err(RowError::TooLarge));
    }

    #[test]
    fn a_picture_a_format_cannot_hold_has_no_encoder() {
        assert!(RowEncoder::new(EXPORT_FORMAT_JPEG, 90, (10, 65_536)).is_none());
        assert!(RowEncoder::new(EXPORT_FORMAT_PNG, 90, (10, 65_536)).is_some());
        assert!(RowEncoder::new(9, 90, (10, 10)).is_none());
    }
}
