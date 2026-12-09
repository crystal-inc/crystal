use std::collections::HashMap;
#[cfg(test)]
use std::ops::Index;
#[cfg(test)]
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::Arc;

use skia_safe::Image;

use crate::scene::versioned::{PinRegistry, ScenePin, VersionHistory};

use super::super::assets::AssetEntry;

pub(crate) enum AssetSource {
    Encoded(Arc<[u8]>),
    Rgba {
        pixels: Arc<[u8]>,
        width: u32,
        height: u32,
    },
}

pub struct AssetRegistration {
    source: AssetSource,
    /// Unique for the process: names this registration to a preparation
    /// service that holds its decoded source elsewhere (`raster_prep::remote`).
    serial: u64,
}

/// On the web the preparation worker keeps a registration's decoded source;
/// once the registration is gone it can let it go.
#[cfg(target_arch = "wasm32")]
impl Drop for AssetRegistration {
    fn drop(&mut self) {
        crate::render::engine::raster_prep::remote::retire(self.serial);
    }
}

fn next_serial() -> u64 {
    static NEXT: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(1);
    NEXT.fetch_add(1, std::sync::atomic::Ordering::Relaxed)
}

pub(crate) enum AssetExportSnapshot {
    Missing,
    Added,
    ResourceBytes,
}

/// What a raster export's materialization of one asset came to.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum RasterAssetSnapshot {
    /// No registration, unreadable metadata, or bytes that do not decode: the
    /// occurrence paints the placeholder, exactly as an unregistered asset does.
    Missing,
    /// A registration whose preparation cannot fit what is left of the budget,
    /// even at the size the export draws it: refused before any decode, painted
    /// as the placeholder and reported by the caller.
    Omitted,
    /// Materialized at the export's size; `retained` bytes were charged.
    Added { retained: usize },
}

impl AssetRegistration {
    pub fn encoded(bytes: Vec<u8>) -> Self {
        Self {
            source: AssetSource::Encoded(bytes.into()),
            serial: next_serial(),
        }
    }

    pub fn rgba(pixels: Vec<u8>, width: u32, height: u32) -> Self {
        Self {
            source: AssetSource::Rgba {
                pixels: pixels.into(),
                width,
                height,
            },
            serial: next_serial(),
        }
    }

    pub(crate) fn serial(&self) -> u64 {
        self.serial
    }

    pub fn encoded_bytes(&self) -> Option<&[u8]> {
        match &self.source {
            AssetSource::Encoded(bytes) => Some(bytes),
            AssetSource::Rgba { .. } => None,
        }
    }

    pub fn rgba_source(&self) -> Option<(&[u8], u32, u32)> {
        match &self.source {
            AssetSource::Encoded(_) => None,
            AssetSource::Rgba {
                pixels,
                width,
                height,
            } => Some((pixels, *width, *height)),
        }
    }

    pub(crate) fn is_encoded(&self) -> bool {
        matches!(self.source, AssetSource::Encoded(_))
    }

    pub(crate) fn pixel_dimensions(&self) -> Option<(u32, u32)> {
        match &self.source {
            AssetSource::Encoded(bytes) => {
                let size = imagesize::blob_size(bytes).ok()?;
                Some((
                    u32::try_from(size.width).ok()?,
                    u32::try_from(size.height).ok()?,
                ))
            }
            AssetSource::Rgba { width, height, .. } => Some((*width, *height)),
        }
    }

    fn export_working_bytes(&self) -> Option<usize> {
        let (width, height) = self.pixel_dimensions()?;
        let rgba = usize::try_from(width)
            .ok()?
            .checked_mul(usize::try_from(height).ok()?)?
            .checked_mul(4)?;
        match &self.source {
            // `Data::new_copy` retains one encoded copy while decode and
            // `make_non_texture_image` may overlap decoded + raster backings.
            AssetSource::Encoded(bytes) => bytes.len().checked_add(rgba.checked_mul(3)?),
            AssetSource::Rgba { pixels, .. } if pixels.len() == rgba => pixels.len().checked_mul(2),
            AssetSource::Rgba { .. } => None,
        }
    }

    /// The bytes a raster export spends preparing this source at `target`
    /// pixels (see `raster::export_raster`): `(peak, retained)`. `peak` is what
    /// is alive at once while it is prepared and must fit what is left of the
    /// budget; `retained` is the raster the export keeps, charged until it ends.
    /// Everything but the retained raster is released before the next asset.
    fn export_raster_bytes(&self, target: (u32, u32)) -> Option<(usize, usize)> {
        let (width, height) = self.pixel_dimensions()?;
        let rgba = |w: u32, h: u32| {
            usize::try_from(w)
                .ok()?
                .checked_mul(usize::try_from(h).ok()?)?
                .checked_mul(4)
        };
        let native = rgba(width, height)?;
        let retained = rgba(target.0, target.1)?;
        let peak = match &self.source {
            // One encoded copy plus the decoder's overlapping full-size backings
            // (the same conservative count `export_working_bytes` makes), plus
            // the halving chain, which is under a third of the decoded source,
            // and the retained raster.
            AssetSource::Encoded(bytes) => bytes
                .len()
                .checked_add(native.checked_mul(3)?)?
                .checked_add(native / 3)?
                .checked_add(retained)?,
            AssetSource::Rgba { pixels, .. } if pixels.len() != native => return None,
            // The registration's pixels are read in place; at native size the
            // raster is one copy of them.
            AssetSource::Rgba { .. } if (width, height) == target => native,
            // Read in place, then the halving chain: the first step (a quarter
            // of the source) is the largest, and two steps are alive at once.
            AssetSource::Rgba { .. } => (native / 2).checked_add(retained)?,
        };
        Some((peak, retained))
    }
}

pub(crate) struct AssetStore {
    entries: HashMap<u32, AssetEntry>,
    /// What this frame's draws asked of image details (`images::detail`),
    /// unioned per asset; drained by the next upload pass.
    detail_wants: std::cell::RefCell<HashMap<u32, crate::render::images::DetailWant>>,
    history: VersionHistory<u32, Option<Arc<AssetRegistration>>>,
    pin_registry: PinRegistry,
    #[cfg(test)]
    export_snapshot_touches: AtomicUsize,
    #[cfg(test)]
    export_entry_mut_touches: AtomicUsize,
}

impl AssetStore {
    #[cfg(test)]
    pub(crate) fn new() -> Self {
        Self::with_pin_registry(PinRegistry::new())
    }

    pub(crate) fn with_pin_registry(pin_registry: PinRegistry) -> Self {
        Self {
            entries: HashMap::new(),
            detail_wants: Default::default(),
            history: VersionHistory::new(),
            pin_registry,
            #[cfg(test)]
            export_snapshot_touches: AtomicUsize::new(0),
            #[cfg(test)]
            export_entry_mut_touches: AtomicUsize::new(0),
        }
    }

    pub(crate) fn empty_export() -> Self {
        Self::with_pin_registry(PinRegistry::new())
    }

    pub(crate) fn register(
        &mut self,
        id: u32,
        registration: Arc<AssetRegistration>,
        cpu_source: Option<Image>,
    ) {
        let revision = self.pin_registry.advance();
        if self.pin_registry.oldest_revision().is_some() {
            let old_registration = self
                .entries
                .get(&id)
                .map(|entry| entry.registration.clone());
            self.history
                .record(&self.pin_registry, revision, id, old_registration);
        }
        self.entries
            .insert(id, AssetEntry::new(registration, cpu_source));
    }

    #[cfg(test)]
    pub(crate) fn insert(&mut self, id: u32, entry: AssetEntry) {
        let registration = entry.registration.clone();
        let revision = self.pin_registry.advance();
        if self.pin_registry.oldest_revision().is_some() {
            let old_registration = self.entries.get(&id).map(|old| old.registration.clone());
            self.history
                .record(&self.pin_registry, revision, id, old_registration);
        }
        self.entries.insert(id, entry);
        debug_assert!(self
            .live_registration(id)
            .is_some_and(|live| Arc::ptr_eq(live, &registration)));
    }

    pub(crate) fn remove(&mut self, id: u32) -> Option<AssetEntry> {
        if !self.entries.contains_key(&id) {
            return None;
        }
        let revision = self.pin_registry.advance();
        if self.pin_registry.oldest_revision().is_some() {
            let old_registration = self
                .entries
                .get(&id)
                .map(|entry| entry.registration.clone())
                .expect("checked asset registration");
            self.history
                .record(&self.pin_registry, revision, id, Some(old_registration));
        }
        self.entries.remove(&id)
    }

    /// Note that a draw asked `want` of `id`'s detail.
    pub(crate) fn want_detail(&self, id: u32, want: crate::render::images::DetailWant) {
        self.detail_wants
            .borrow_mut()
            .entry(id)
            .and_modify(|wanted| *wanted = wanted.union(want))
            .or_insert(want);
    }

    /// What draws asked of details since the last call.
    pub(crate) fn take_detail_wants(&mut self) -> HashMap<u32, crate::render::images::DetailWant> {
        std::mem::take(self.detail_wants.get_mut())
    }

    pub(crate) fn live_registration(&self, id: u32) -> Option<&Arc<AssetRegistration>> {
        self.entries.get(&id).map(|entry| &entry.registration)
    }

    pub(crate) fn pinned<'a>(&'a self, pin: &ScenePin) -> PinnedAssetView<'a> {
        PinnedAssetView::new(self, pin)
    }

    pub(crate) fn export_snapshot_selected_into(
        &self,
        pin: &ScenePin,
        id: u32,
        snapshot: &mut Self,
        remaining_bytes: &mut usize,
    ) -> AssetExportSnapshot {
        let view = self.pinned(pin);
        let Some(registration) = view.get(id) else {
            return AssetExportSnapshot::Missing;
        };
        let Some(retained_bytes) = registration
            .export_working_bytes()
            .and_then(|bytes| bytes.checked_add(std::mem::size_of::<AssetEntry>()))
        else {
            // Malformed or unsupported metadata keeps the existing placeholder
            // behavior without entering a decoder merely to discover its size.
            return AssetExportSnapshot::Missing;
        };
        let Some(remaining) = remaining_bytes.checked_sub(retained_bytes) else {
            return AssetExportSnapshot::ResourceBytes;
        };
        *remaining_bytes = remaining;
        #[cfg(test)]
        self.export_snapshot_touches.fetch_add(1, Ordering::Relaxed);
        let cpu_source = registration
            .rgba_source()
            .and_then(|(rgba, width, height)| {
                super::super::assets::raster_from_rgba(rgba, width, height)
            });
        snapshot
            .entries
            .insert(id, AssetEntry::new(registration.clone(), cpu_source));
        AssetExportSnapshot::Added
    }

    /// Materialize asset `id`, as pinned, into a raster export's `snapshot` at
    /// the size the export draws it: `footprint` is the largest device size any
    /// occurrence paints its whole source at (see
    /// `images::image_source_device_footprint`). The source is decoded and
    /// downsampled to that size (never above native), and only that raster is
    /// retained, so an export's image cost follows its output rather than the
    /// sources' resolution.
    ///
    /// Admission happens from the registration's metadata BEFORE any decode: a
    /// preparation whose peak cannot fit `remaining_bytes` is `Omitted`, and
    /// nothing is decoded or charged for it.
    pub(crate) fn export_raster_snapshot_into(
        &self,
        pin: &ScenePin,
        id: u32,
        footprint: (f32, f32),
        snapshot: &mut Self,
        remaining_bytes: &mut usize,
    ) -> RasterAssetSnapshot {
        let view = self.pinned(pin);
        let Some(registration) = view.get(id) else {
            return RasterAssetSnapshot::Missing;
        };
        let Some(native) = registration.pixel_dimensions() else {
            return RasterAssetSnapshot::Missing;
        };
        let Some(target) = crate::render::images::export_raster_target(footprint, native) else {
            return RasterAssetSnapshot::Missing;
        };
        let entry_bytes = std::mem::size_of::<AssetEntry>();
        let Some((peak, retained)) =
            registration
                .export_raster_bytes(target)
                .and_then(|(peak, retained)| {
                    Some((
                        peak.checked_add(entry_bytes)?,
                        retained.checked_add(entry_bytes)?,
                    ))
                })
        else {
            return RasterAssetSnapshot::Missing;
        };
        if peak > *remaining_bytes {
            return RasterAssetSnapshot::Omitted;
        }
        #[cfg(test)]
        self.export_snapshot_touches.fetch_add(1, Ordering::Relaxed);
        let Some((image, decoded_native)) =
            super::super::raster::export_raster(registration, native, target)
        else {
            return RasterAssetSnapshot::Missing;
        };
        // A swapped orientation keeps the area the admission counted.
        let retained = retained.max(
            (image.width().max(0) as usize)
                .saturating_mul(image.height().max(0) as usize)
                .saturating_mul(4)
                .saturating_add(entry_bytes),
        );
        let Some(remaining) = remaining_bytes.checked_sub(retained) else {
            return RasterAssetSnapshot::Omitted;
        };
        *remaining_bytes = remaining;
        let mut entry = AssetEntry::new(registration.clone(), Some(image));
        entry.export_native_px = Some(decoded_native);
        snapshot.entries.insert(id, entry);
        RasterAssetSnapshot::Added { retained }
    }

    #[cfg(test)]
    #[allow(dead_code)]
    pub(crate) fn reset_export_snapshot_touches_for_test(&self) {
        self.export_snapshot_touches.store(0, Ordering::Relaxed);
    }

    #[cfg(test)]
    #[allow(dead_code)]
    pub(crate) fn export_snapshot_touches_for_test(&self) -> usize {
        self.export_snapshot_touches.load(Ordering::Relaxed)
    }

    pub(crate) fn get(&self, id: &u32) -> Option<&AssetEntry> {
        self.entries.get(id)
    }

    pub(crate) fn get_mut(&mut self, id: &u32) -> Option<&mut AssetEntry> {
        #[cfg(test)]
        self.export_entry_mut_touches
            .fetch_add(1, Ordering::Relaxed);
        self.entries.get_mut(id)
    }

    #[cfg(test)]
    #[allow(dead_code)]
    pub(crate) fn reset_export_entry_mut_touches_for_test(&self) {
        self.export_entry_mut_touches.store(0, Ordering::Relaxed);
    }

    #[cfg(test)]
    #[allow(dead_code)]
    pub(crate) fn export_entry_mut_touches_for_test(&self) -> usize {
        self.export_entry_mut_touches.load(Ordering::Relaxed)
    }

    pub(crate) fn values(&self) -> impl Iterator<Item = &AssetEntry> {
        self.entries.values()
    }

    pub(crate) fn iter(&self) -> impl Iterator<Item = (&u32, &AssetEntry)> {
        self.entries.iter()
    }

    pub(crate) fn collect_version_history(&mut self) {
        self.history.collect(&self.pin_registry);
    }

    #[cfg(test)]
    pub(crate) fn history_len_for_test(&mut self) -> usize {
        self.history.collect(&self.pin_registry);
        self.history.len()
    }
}

#[cfg(test)]
impl Index<&u32> for AssetStore {
    type Output = AssetEntry;

    fn index(&self, index: &u32) -> &Self::Output {
        &self.entries[index]
    }
}

pub struct PinnedAssetView<'a> {
    store: &'a AssetStore,
    revision: u64,
}

impl<'a> PinnedAssetView<'a> {
    fn new(store: &'a AssetStore, pin: &ScenePin) -> Self {
        assert!(
            store.pin_registry.owns(pin),
            "scene pin is not live for this asset store"
        );
        Self {
            store,
            revision: pin.revision(),
        }
    }

    pub fn get(&self, id: u32) -> Option<&'a Arc<AssetRegistration>> {
        match self.store.history.resolve(&id, self.revision) {
            Some(registration) => registration.as_ref(),
            None => self.store.live_registration(id),
        }
    }
}

#[cfg(test)]
mod export_admission_tests {
    use super::*;

    fn png_header(width: u32, height: u32) -> Vec<u8> {
        let mut bytes = b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR".to_vec();
        bytes.extend_from_slice(&width.to_be_bytes());
        bytes.extend_from_slice(&height.to_be_bytes());
        bytes.extend_from_slice(&[8, 6, 0, 0, 0]);
        bytes
    }

    #[test]
    fn encoded_export_admission_counts_copy_and_three_pixel_buffers() {
        let bytes = png_header(8, 4);
        let registration = AssetRegistration::encoded(bytes.clone());
        assert_eq!(
            registration.export_working_bytes(),
            Some(bytes.len() + 8 * 4 * 4 * 3),
        );
    }

    /// A 2000 × 1500 photo drawn at 160 × 120 keeps 160 × 120 pixels: 75 KiB,
    /// not the 11.4 MiB source (nor the 22.9 MiB the full-size admission
    /// charged), and the export's remaining budget moves by exactly that.
    #[test]
    fn a_raster_export_retains_an_image_at_the_size_it_draws_it() {
        let mut store = AssetStore::new();
        let pixels = [10u8, 20, 30, 255].repeat(2000 * 1500);
        store.register(
            7,
            Arc::new(AssetRegistration::rgba(pixels, 2000, 1500)),
            None,
        );
        let pin = store.pin_registry.pin();
        let mut snapshot = AssetStore::empty_export();
        let budget = 128 * 1024 * 1024;
        let mut remaining = budget;
        let outcome = store.export_raster_snapshot_into(
            &pin,
            7,
            (160.0, 120.0),
            &mut snapshot,
            &mut remaining,
        );
        let retained = 160 * 120 * 4 + std::mem::size_of::<AssetEntry>();
        assert_eq!(outcome, RasterAssetSnapshot::Added { retained });
        assert_eq!(budget - remaining, retained);
        let entry = snapshot.get(&7).expect("materialized");
        let image = entry.cpu_source.as_ref().expect("raster");
        assert_eq!((image.width(), image.height()), (160, 120));
        assert_eq!(entry.export_native_px, Some((2000, 1500)));
    }

    /// An image drawn at or above its native size keeps every source pixel.
    #[test]
    fn a_raster_export_never_upsamples_a_source() {
        let mut store = AssetStore::new();
        store.register(
            7,
            Arc::new(AssetRegistration::rgba(
                [1u8, 2, 3, 255].repeat(8 * 4),
                8,
                4,
            )),
            None,
        );
        let pin = store.pin_registry.pin();
        let mut snapshot = AssetStore::empty_export();
        let mut remaining = usize::MAX;
        store.export_raster_snapshot_into(&pin, 7, (800.0, 400.0), &mut snapshot, &mut remaining);
        let image = snapshot
            .get(&7)
            .and_then(|entry| entry.cpu_source.as_ref())
            .expect("raster");
        assert_eq!((image.width(), image.height()), (8, 4));
    }

    /// A preparation that cannot fit is refused from metadata alone: nothing is
    /// decoded, charged or stored.
    #[test]
    fn a_raster_export_omits_an_image_whose_preparation_cannot_fit() {
        let mut store = AssetStore::new();
        store.register(
            7,
            Arc::new(AssetRegistration::encoded(png_header(10_000, 10_000))),
            None,
        );
        let pin = store.pin_registry.pin();
        let mut snapshot = AssetStore::empty_export();
        let mut remaining = 128 * 1024 * 1024;
        let outcome =
            store.export_raster_snapshot_into(&pin, 7, (1.0, 1.0), &mut snapshot, &mut remaining);
        assert_eq!(outcome, RasterAssetSnapshot::Omitted);
        assert_eq!(remaining, 128 * 1024 * 1024);
        assert!(snapshot.get(&7).is_none());
        assert_eq!(store.export_snapshot_touches.load(Ordering::Relaxed), 0);
    }
}
