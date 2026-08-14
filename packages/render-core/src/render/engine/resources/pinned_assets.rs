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
}

impl AssetRegistration {
    pub fn encoded(bytes: Vec<u8>) -> Self {
        Self {
            source: AssetSource::Encoded(bytes.into()),
        }
    }

    pub fn rgba(pixels: Vec<u8>, width: u32, height: u32) -> Self {
        Self {
            source: AssetSource::Rgba {
                pixels: pixels.into(),
                width,
                height,
            },
        }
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
}

pub(crate) struct AssetStore {
    entries: HashMap<u32, AssetEntry>,
    history: VersionHistory<u32, Option<Arc<AssetRegistration>>>,
    pin_registry: PinRegistry,
    #[cfg(test)]
    export_snapshot_touches: AtomicUsize,
}

impl AssetStore {
    #[cfg(test)]
    pub(crate) fn new() -> Self {
        Self::with_pin_registry(PinRegistry::new())
    }

    pub(crate) fn with_pin_registry(pin_registry: PinRegistry) -> Self {
        Self {
            entries: HashMap::new(),
            history: VersionHistory::new(),
            pin_registry,
            #[cfg(test)]
            export_snapshot_touches: AtomicUsize::new(0),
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
    ) -> bool {
        let view = self.pinned(pin);
        let Some(registration) = view.get(id) else {
            return true;
        };
        let Some(retained_bytes) = (match &registration.source {
            AssetSource::Encoded(bytes) => Some(bytes.len()),
            AssetSource::Rgba { pixels, .. } => pixels.len().checked_mul(2),
        })
        .and_then(|bytes| bytes.checked_add(std::mem::size_of::<AssetEntry>())) else {
            return false;
        };
        let Some(remaining) = remaining_bytes.checked_sub(retained_bytes) else {
            return false;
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
        true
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
        self.entries.get_mut(id)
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
