//! The pictures of a PDF export: which it shows, and what of each goes into the
//! document.
//!
//! A JPEG goes in as the file it is: nothing is decoded, every pixel of the
//! photo is there, and it costs its bytes. Any other picture goes in as its
//! pixels. When all of them do not fit at their own size, all of them go in at one
//! lower density, so that none is left out because of those before it; a photo is
//! then pressed as a JPEG again.
//!
//! What a raster island shows is drawn into the island, so it is prepared for
//! that at the island's scale, as a raster export prepares it. An island that
//! cannot be baked leaves its nodes to the vector walk, so the pictures of the
//! page are planned once the islands are known.

use std::collections::{hash_map::Entry, HashMap};
use std::sync::Arc;

use skia_safe::codec::EncodedOrigin;
use skia_safe::{EncodedImageFormat, Image};

use super::super::resources::pinned_assets::{
    AssetRegistration, ExportRaster, PinnedAssetView, RasterAssetSnapshot,
};
use super::super::AssetStore;
use crate::export::pdf::{
    picture_key, PdfImageMemoryBudget, PdfImageResolution, PdfImageResolver, PdfPicture, PictureKey,
};
use crate::render::images::{export_raster_target, image_source_device_footprint, toned};
use crate::scene::paint_data::ImageRef;
use crate::scene::versioned::ScenePin;

#[cfg(feature = "blood")]
#[repr(C)]
struct BloodPdfDensity {
    low: f32,
    high: f32,
    sample: f32,
    step: u32,
}

#[cfg(feature = "blood")]
unsafe extern "C" {
    fn crystal_export_pdf_next_density(state: &mut BloodPdfDensity, fits: bool) -> bool;
    fn crystal_export_pdf_use_jpeg(density: f32, file: u64, drawn: u64) -> bool;
    fn crystal_export_pdf_image_room(remaining: u64) -> u64;
}

/// The least and the most pixels per page unit pictures are embedded at when their
/// own pixels do not all fit: 36 and 576 to the inch.
const DENSITIES: (f32, f32) = (0.5, 8.0);

/// How a photo drawn for the document is pressed.
const PHOTO_QUALITY: u32 = 92;

/// One picture as the page, or one island, uses it.
struct Use {
    image: ImageRef,
    /// The island that draws it; `None` on the page itself.
    island: Option<u32>,
    /// The first node that shows it.
    node: u32,
    /// The largest size, in page units, its whole source is drawn at.
    size: (f32, f32),
    /// The pixel size of the upright source, from its header.
    native: Option<(u32, u32)>,
    /// The file and how its pixels lie, of a photo (`plain_jpeg`).
    photo: Option<(Arc<[u8]>, EncodedOrigin)>,
}

#[derive(Default)]
pub(super) struct PdfImages {
    uses: Vec<Use>,
    index: HashMap<(PictureKey, Option<u32>), usize>,
    /// The largest size the islands draw each of their assets at.
    island_sizes: HashMap<u32, (f32, f32)>,
    /// The pictures of the page, once the islands are known, and the density
    /// their pixels are embedded at.
    page: Option<(Vec<Use>, f32)>,
    prepared: HashMap<PictureKey, PdfImageResolution>,
    cursor: usize,
    /// Nodes in islands whose picture did not fit.
    pub(super) omitted: Vec<u32>,
}

impl PdfImages {
    /// Note that `node`, a `width × height` box, shows `image`, drawn by
    /// `island` when it lies in one. Answers whether this is a new entry.
    pub(super) fn note(
        &mut self,
        image: &ImageRef,
        node: u32,
        (width, height): (f32, f32),
        island: Option<u32>,
        assets: &PinnedAssetView<'_>,
    ) -> bool {
        let picture = picture_key(image);
        let known = self.index.get(&(picture, island)).copied();
        let entry = known.unwrap_or(self.uses.len());
        if known.is_none() {
            self.index.insert((picture, island), entry);
            let registration = assets.get(image.asset_id);
            let photo = registration.and_then(|registration| registration.plain_jpeg());
            let turned = photo
                .as_ref()
                .is_some_and(|(_, origin)| origin.swaps_width_height());
            let native = registration.and_then(|registration| registration.pixel_dimensions());
            self.uses.push(Use {
                image: *image,
                island,
                node,
                size: (0.0, 0.0),
                native: native.map(|(w, h)| if turned { (h, w) } else { (w, h) }),
                photo,
            });
        }
        let found = &mut self.uses[entry];
        if let Some(native) = found.native {
            let size =
                image_source_device_footprint(image, (width, height), (width, height), native);
            found.size = larger(found.size, size);
            if island.is_some() {
                let drawn = self.island_sizes.entry(image.asset_id).or_default();
                *drawn = larger(*drawn, size);
            }
        }
        known.is_none()
    }

    /// Prepare the next picture an island draws, at `scale` pixels per unit,
    /// into `snapshot`. `false` when all of them are there.
    pub(super) fn prepare_next_for_islands(
        &mut self,
        scale: f32,
        live: &AssetStore,
        pin: &ScenePin,
        snapshot: &mut AssetStore,
        remaining_bytes: &mut usize,
    ) -> bool {
        while let Some(next) = self.uses.get(self.cursor) {
            self.cursor += 1;
            let asset = next.image.asset_id;
            if next.island.is_none() || snapshot.get(&asset).is_some() {
                continue;
            }
            // One raster serves every island that draws the asset.
            let size = self.island_sizes.get(&asset).copied().unwrap_or_default();
            let footprint = (size.0 * scale, size.1 * scale);
            let outcome =
                live.export_raster_snapshot_into(pin, asset, footprint, snapshot, remaining_bytes);
            if outcome == RasterAssetSnapshot::Omitted {
                self.omitted.push(next.node);
            }
            return true;
        }
        self.cursor = 0;
        false
    }

    /// Prepare the next picture of the page itself, which is what no `baked`
    /// island draws. `false` when all of them are there.
    pub(super) fn prepare_next_for_page(
        &mut self,
        baked: impl Fn(u32) -> bool,
        assets: &PinnedAssetView<'_>,
        budget: &mut PdfImageMemoryBudget,
    ) -> bool {
        let uses = &mut self.uses;
        let (page, density) = self.page.get_or_insert_with(|| {
            let mut page: Vec<Use> = Vec::new();
            let mut at: HashMap<PictureKey, usize> = HashMap::new();
            for shown in uses
                .drain(..)
                .filter(|shown| !shown.island.is_some_and(&baked))
            {
                match at.entry(picture_key(&shown.image)) {
                    Entry::Occupied(entry) => {
                        let first = &mut page[*entry.get()];
                        first.size = larger(first.size, shown.size);
                    }
                    Entry::Vacant(entry) => {
                        entry.insert(page.len());
                        page.push(shown);
                    }
                }
            }
            // The writer checks the finished document against what the pictures
            // leave, so their place in it counts too. The last quarter is for the
            // rest of the page.
            #[cfg(feature = "blood")]
            let room = crate::blood::checked(|| unsafe {
                crystal_export_pdf_image_room(budget.remaining_bytes() as u64)
            });
            #[cfg(not(feature = "blood"))]
            let room = budget.remaining_bytes() as u64 / 4 * 3;
            let density = highest_density(|density| {
                page.iter()
                    .filter_map(|shown| Embedding::of(shown, density, assets))
                    .map(|embedding| embedding.cost().saturating_add(embedding.written()))
                    .fold(0u64, u64::saturating_add)
                    <= room
            });
            (page, density)
        });
        let Some(shown) = page.get(self.cursor) else {
            return false;
        };
        self.cursor += 1;
        let resolution = match Embedding::of(shown, *density, assets) {
            Some(embedding) => embedding.prepare(shown, budget),
            None => PdfImageResolution::Missing,
        };
        self.prepared.insert(picture_key(&shown.image), resolution);
        true
    }
}

impl PdfImageResolver for PdfImages {
    fn resolve(&self, image: &ImageRef) -> PdfImageResolution {
        self.prepared
            .get(&picture_key(image))
            .cloned()
            .unwrap_or(PdfImageResolution::Missing)
    }
}

fn larger(a: (f32, f32), b: (f32, f32)) -> (f32, f32) {
    (a.0.max(b.0), a.1.max(b.1))
}

/// The highest density at which all pictures fit; no limit when they do at their
/// own size.
#[cfg(feature = "blood")]
fn highest_density(fits: impl Fn(f32) -> bool) -> f32 {
    let mut state = BloodPdfDensity {
        low: DENSITIES.0,
        high: DENSITIES.1,
        sample: f32::INFINITY,
        step: 0,
    };
    loop {
        let accepted = fits(state.sample);
        if crate::blood::checked(|| unsafe {
            crystal_export_pdf_next_density(&mut state, accepted)
        }) {
            return state.sample;
        }
    }
}

#[cfg(not(feature = "blood"))]
fn highest_density(fits: impl Fn(f32) -> bool) -> f32 {
    if fits(f32::INFINITY) {
        return f32::INFINITY;
    }
    let (mut low, mut high) = DENSITIES;
    for _ in 0..6 {
        let middle = (low * high).sqrt();
        if fits(middle) {
            low = middle;
        } else {
            high = middle;
        }
    }
    low
}

/// What of a picture goes into the document.
enum Embedding<'a> {
    File(Arc<[u8]>, EncodedOrigin),
    /// The source drawn at `footprint`, `size` pixels.
    Drawn {
        registration: &'a AssetRegistration,
        footprint: (f32, f32),
        size: (u32, u32),
        photo: bool,
    },
}

impl<'a> Embedding<'a> {
    /// A photo's file, unless its tones are adjusted or it costs less drawn at
    /// `density`. `None` without readable bytes.
    fn of(shown: &Use, density: f32, assets: &PinnedAssetView<'a>) -> Option<Self> {
        let registration = assets.get(shown.image.asset_id)?;
        let footprint = (shown.size.0 * density, shown.size.1 * density);
        let drawn = Self::Drawn {
            registration,
            footprint,
            size: export_raster_target(footprint, shown.native?)?,
            photo: shown.photo.is_some(),
        };
        let (_, tones) = picture_key(&shown.image);
        let file = shown.photo.as_ref().filter(|_| tones.is_none());
        let file = file.map(|(file, origin)| Self::File(file.clone(), *origin));
        #[cfg(feature = "blood")]
        return Some(match file {
            Some(file)
                if crate::blood::checked(|| unsafe {
                    crystal_export_pdf_use_jpeg(density, file.cost(), drawn.cost())
                }) =>
            {
                file
            }
            _ => drawn,
        });
        #[cfg(not(feature = "blood"))]
        Some(match file {
            Some(file) if density.is_infinite() || file.cost() <= drawn.cost() => file,
            _ => drawn,
        })
    }

    fn cost(&self) -> u64 {
        match self {
            Self::File(file, _) => PdfImageMemoryBudget::file_bytes(file.len() as u64),
            // Eight bits a pixel is more than a photo takes at `PHOTO_QUALITY`.
            Self::Drawn {
                size, photo: true, ..
            } => PdfImageMemoryBudget::file_bytes(u64::from(size.0) * u64::from(size.1)),
            Self::Drawn { size, .. } => {
                PdfImageMemoryBudget::required_bytes(size.0 as i32, size.1 as i32)
                    .unwrap_or(u64::MAX)
            }
        }
    }

    /// What it takes of the finished document.
    fn written(&self) -> u64 {
        match self {
            Self::Drawn {
                size, photo: false, ..
            } => PdfImageMemoryBudget::written_bytes(size.0 as i32, size.1 as i32)
                .unwrap_or(u64::MAX),
            _ => self.cost(),
        }
    }

    /// Reserved before anything is decoded; what fails to decode is refunded.
    fn prepare(self, shown: &Use, budget: &mut PdfImageMemoryBudget) -> PdfImageResolution {
        let cost = self.cost();
        if !budget.reserve_bytes(usize::try_from(cost).unwrap_or(usize::MAX)) {
            return PdfImageResolution::BudgetRejected;
        }
        let resolution = match self {
            Self::File(file, origin) => shown
                .native
                .and_then(|native| PdfPicture::from_jpeg(&file, native, origin))
                .map_or(PdfImageResolution::Missing, PdfImageResolution::Picture),
            Self::Drawn {
                registration,
                footprint,
                photo,
                ..
            } => match registration.export_raster_at(footprint, usize::MAX) {
                ExportRaster::Ready { image, native } => {
                    drawn_picture(image, native, shown.image.adjust, photo)
                        .map_or(PdfImageResolution::Missing, PdfImageResolution::Picture)
                }
                ExportRaster::Omitted => PdfImageResolution::BudgetRejected,
                ExportRaster::Missing => PdfImageResolution::Missing,
            },
        };
        if !matches!(resolution, PdfImageResolution::Picture(_)) {
            budget.release_bytes(cost);
        }
        resolution
    }
}

fn drawn_picture(
    image: Image,
    native: (u32, u32),
    tones: Option<[f32; 7]>,
    photo: bool,
) -> Option<PdfPicture> {
    let image = match tones {
        Some(tones) => toned(&image, tones)?,
        None => image,
    };
    if photo {
        let file = image.encode(None, EncodedImageFormat::JPEG, PHOTO_QUALITY)?;
        return PdfPicture::from_jpeg(file.as_bytes(), native, EncodedOrigin::TopLeft);
    }
    let (pixels, width, height) = read_image_rgba(&image)?;
    PdfPicture::from_rgba8(pixels, width, height, native)
}

/// Read a decoded raster `Image`'s pixels as straight-alpha RGBA8 + dimensions.
/// `None` on a degenerate size or a read-back failure.
fn read_image_rgba(img: &Image) -> Option<(Arc<[u8]>, u32, u32)> {
    let (w, h) = (img.width(), img.height());
    if w <= 0 || h <= 0 {
        return None;
    }
    let info = skia_safe::ImageInfo::new(
        (w, h),
        skia_safe::ColorType::RGBA8888,
        skia_safe::AlphaType::Unpremul,
        None,
    );
    #[cfg(feature = "blood")]
    let (row_bytes, total_bytes) = crate::export::blood::readback_size(w, h)?;
    #[cfg(not(feature = "blood"))]
    let (row_bytes, total_bytes) = (w as usize * 4, w as usize * 4 * h as usize);
    let mut buf = vec![0u8; total_bytes];
    img.read_pixels(
        &info,
        &mut buf,
        row_bytes,
        (0, 0),
        skia_safe::image::CachingHint::Disallow,
    )
    .then_some((buf.into(), w as u32, h as u32))
}
