use std::collections::{BTreeSet, HashMap};
use std::ops::Bound::{Excluded, Unbounded};
use std::ops::Deref;
#[cfg(test)]
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::Arc;

use crate::scene::shapes_pool::SCENE_WALK_VISIT_LIMIT;
use crate::scene::versioned::{PinRegistry, ScenePin, VersionHistory};
use crate::text::fonts::{
    font_face_alias, font_family_alias, FontFaceStyle, FontFlags, FontStore,
};

// Candidate indexes are metadata and can outlive the registration revision they
// accelerated, so byte admission alone cannot bound this scan.
const MAX_FONT_EXPORT_CANDIDATES: usize = SCENE_WALK_VISIT_LIMIT;

#[derive(Clone, Copy, Debug, Eq, Hash, Ord, PartialEq, PartialOrd)]
pub struct FontKey {
    family_id: u32,
    face_id: u32,
    weight: u32,
    style: u8,
}

impl FontKey {
    pub fn new(id: u32, weight: u32, style: u8) -> Self {
        Self::for_face(id, id, weight, style)
    }

    pub fn for_face(family_id: u32, face_id: u32, weight: u32, style: u8) -> Self {
        Self {
            family_id,
            face_id,
            weight,
            style,
        }
    }

    fn family_id(self) -> u32 {
        self.family_id
    }
}

pub struct FontRegistration {
    key: FontKey,
    bytes: Arc<[u8]>,
    family_alias: Arc<str>,
    alias: Arc<str>,
    flags: u8,
}

pub(crate) enum FontExportSnapshotStep {
    Progress,
    Done,
    ResourceLimit,
    ResourceBytes,
}

pub(crate) struct FontExportSnapshotCursor {
    family_index: usize,
    family_after: Option<FontKey>,
    global_after: Option<FontKey>,
    global_phase: bool,
    inspected_candidates: usize,
    candidate_limit: usize,
    seen: std::collections::HashSet<FontKey>,
}

impl FontExportSnapshotCursor {
    pub(crate) fn new() -> Self {
        Self::with_candidate_limit(MAX_FONT_EXPORT_CANDIDATES)
    }

    pub(super) fn with_candidate_limit(candidate_limit: usize) -> Self {
        Self {
            family_index: 0,
            family_after: None,
            global_after: None,
            global_phase: false,
            inspected_candidates: 0,
            candidate_limit,
            seen: std::collections::HashSet::new(),
        }
    }

    fn inspect_candidate(&mut self) -> bool {
        let Some(inspected) = self.inspected_candidates.checked_add(1) else {
            return false;
        };
        if inspected > self.candidate_limit {
            return false;
        }
        self.inspected_candidates = inspected;
        true
    }
}

impl FontRegistration {
    pub(crate) fn new(key: FontKey, bytes: Vec<u8>, flags: u8) -> Self {
        // Derived through the shared alias functions rather than formatted here,
        // so the measurement-only store and the painting store register the same
        // face under the same name by construction.
        let family_alias: Arc<str> = font_family_alias(key.family_id, key.weight, key.style).into();
        let alias: Arc<str> =
            font_face_alias(key.family_id, key.face_id, key.weight, key.style).into();
        Self {
            key,
            bytes: bytes.into(),
            family_alias,
            alias,
            flags,
        }
    }

    pub fn key(&self) -> FontKey {
        self.key
    }

    pub fn bytes(&self) -> &[u8] {
        &self.bytes
    }

    pub fn alias(&self) -> &str {
        &self.alias
    }

    pub fn family_alias(&self) -> &str {
        &self.family_alias
    }

    pub fn is_canonical(&self) -> bool {
        self.key.family_id == self.key.face_id
    }

    pub fn flags(&self) -> u8 {
        self.flags
    }

    fn font_flags(&self) -> FontFlags {
        FontFlags::from_bits(self.flags)
    }
}

pub(crate) struct FontResourceStore {
    cache: FontStore,
    registrations: HashMap<FontKey, Arc<FontRegistration>>,
    family_keys: HashMap<u32, BTreeSet<FontKey>>,
    /// Monotonic candidate index. Membership is rechecked against the pinned
    /// registration, so replacements/removals remain revision-correct without
    /// versioning this metadata-only acceleration structure.
    global_candidate_keys: BTreeSet<FontKey>,
    history: VersionHistory<FontKey, Option<Arc<FontRegistration>>>,
    pin_registry: PinRegistry,
    #[cfg(test)]
    export_snapshot_touches: AtomicUsize,
}

impl FontResourceStore {
    #[cfg(test)]
    pub(crate) fn with_pin_registry(pin_registry: PinRegistry) -> Self {
        Self {
            cache: FontStore::new(),
            registrations: HashMap::new(),
            family_keys: HashMap::new(),
            global_candidate_keys: BTreeSet::new(),
            history: VersionHistory::new(),
            pin_registry,
            #[cfg(test)]
            export_snapshot_touches: AtomicUsize::new(0),
        }
    }

    pub(crate) fn with_bundled(pin_registry: PinRegistry) -> Self {
        Self {
            cache: FontStore::with_bundled(),
            registrations: HashMap::new(),
            family_keys: HashMap::new(),
            global_candidate_keys: BTreeSet::new(),
            history: VersionHistory::new(),
            pin_registry,
            #[cfg(test)]
            export_snapshot_touches: AtomicUsize::new(0),
        }
    }

    pub(crate) fn register(&mut self, registration: Arc<FontRegistration>) -> bool {
        if !self.cache.register_family_face_with_style(
            registration.bytes(),
            registration.family_alias(),
            registration.alias(),
            registration.is_canonical(),
            FontFaceStyle::new(registration.key.weight, registration.key.style == 1),
            registration.font_flags(),
        ) {
            return false;
        }
        self.record_and_replace(registration);
        true
    }

    fn record_and_replace(&mut self, registration: Arc<FontRegistration>) {
        let key = registration.key();
        if registration.flags() & 0b11 != 0 {
            self.global_candidate_keys.insert(key);
        }
        self.family_keys
            .entry(key.family_id())
            .or_default()
            .insert(key);
        let revision = self.pin_registry.advance();
        if self.pin_registry.oldest_revision().is_some() {
            let old_registration = self.registrations.get(&key).cloned();
            self.history
                .record(&self.pin_registry, revision, key, old_registration);
        }
        self.registrations.insert(key, registration);
    }

    #[allow(dead_code)]
    pub(crate) fn remove(&mut self, key: FontKey) -> bool {
        if !self.registrations.contains_key(&key) {
            return false;
        }
        let revision = self.pin_registry.advance();
        if self.pin_registry.oldest_revision().is_some() {
            let old_registration = self
                .registrations
                .get(&key)
                .cloned()
                .expect("checked font registration");
            self.history
                .record(&self.pin_registry, revision, key, Some(old_registration));
        }
        self.registrations.remove(&key);
        true
    }

    pub(crate) fn live_registration(&self, key: FontKey) -> Option<&Arc<FontRegistration>> {
        self.registrations.get(&key)
    }

    pub(crate) fn pinned<'a>(&'a self, pin: &ScenePin) -> PinnedFontView<'a> {
        PinnedFontView::new(self, pin)
    }

    pub(crate) fn export_snapshot_selected_next(
        &self,
        pin: &ScenePin,
        family_ids: &[u32],
        cursor: &mut FontExportSnapshotCursor,
        snapshot: &mut FontStore,
        remaining_bytes: &mut usize,
    ) -> FontExportSnapshotStep {
        let view = self.pinned(pin);
        let key = if !cursor.global_phase {
            let Some(&family_id) = family_ids.get(cursor.family_index) else {
                cursor.global_phase = true;
                return FontExportSnapshotStep::Progress;
            };
            let Some(keys) = self.family_keys.get(&family_id) else {
                cursor.family_index += 1;
                cursor.family_after = None;
                return FontExportSnapshotStep::Progress;
            };
            let next = match cursor.family_after {
                Some(after) => keys.range((Excluded(after), Unbounded)).next().copied(),
                None => keys.iter().next().copied(),
            };
            let Some(key) = next else {
                cursor.family_index += 1;
                cursor.family_after = None;
                return FontExportSnapshotStep::Progress;
            };
            cursor.family_after = Some(key);
            key
        } else {
            let next = match cursor.global_after {
                Some(after) => self
                    .global_candidate_keys
                    .range((Excluded(after), Unbounded))
                    .next()
                    .copied(),
                None => self.global_candidate_keys.iter().next().copied(),
            };
            let Some(key) = next else {
                return FontExportSnapshotStep::Done;
            };
            cursor.global_after = Some(key);
            key
        };
        if !cursor.inspect_candidate() {
            return FontExportSnapshotStep::ResourceLimit;
        }
        let Some(registration) = view.get(key) else {
            return FontExportSnapshotStep::Progress;
        };
        if cursor.global_phase && registration.flags() & 0b11 == 0 {
            return FontExportSnapshotStep::Progress;
        }
        if cursor.seen.contains(&key) {
            return FontExportSnapshotStep::Progress;
        }
        let Some(bytes) = registration
            .bytes()
            .len()
            .checked_mul(4)
            .and_then(|bytes| bytes.checked_add(registration.alias().len()))
            .and_then(|bytes| bytes.checked_add(registration.family_alias().len()))
            .and_then(|bytes| {
                bytes.checked_add(std::mem::size_of::<FontKey>() + 3 * std::mem::size_of::<usize>())
            })
        else {
            return FontExportSnapshotStep::ResourceBytes;
        };
        let Some(remaining) = remaining_bytes.checked_sub(bytes) else {
            return FontExportSnapshotStep::ResourceBytes;
        };
        if cursor.seen.try_reserve(1).is_err() {
            return FontExportSnapshotStep::ResourceBytes;
        }
        #[cfg(test)]
        self.export_snapshot_touches.fetch_add(1, Ordering::Relaxed);
        if !snapshot.register_family_face_with_style(
            registration.bytes(),
            registration.family_alias(),
            registration.alias(),
            registration.is_canonical(),
            FontFaceStyle::new(registration.key.weight, registration.key.style == 1),
            registration.font_flags(),
        ) {
            return FontExportSnapshotStep::ResourceBytes;
        }
        cursor.seen.insert(key);
        *remaining_bytes = remaining;
        FontExportSnapshotStep::Progress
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

    pub(crate) fn collect_version_history(&mut self) {
        self.history.collect(&self.pin_registry);
    }

    #[cfg(test)]
    pub(crate) fn history_len_for_test(&mut self) -> usize {
        self.history.collect(&self.pin_registry);
        self.history.len()
    }
}

impl Deref for FontResourceStore {
    type Target = FontStore;

    fn deref(&self) -> &Self::Target {
        &self.cache
    }
}

pub struct PinnedFontView<'a> {
    store: &'a FontResourceStore,
    revision: u64,
}

impl<'a> PinnedFontView<'a> {
    fn new(store: &'a FontResourceStore, pin: &ScenePin) -> Self {
        assert!(
            store.pin_registry.owns(pin),
            "scene pin is not live for this font store"
        );
        Self {
            store,
            revision: pin.revision(),
        }
    }

    pub fn get(&self, key: FontKey) -> Option<&'a Arc<FontRegistration>> {
        match self.store.history.resolve(&key, self.revision) {
            Some(registration) => registration.as_ref(),
            None => self.store.live_registration(key),
        }
    }

    #[cfg(test)]
    pub fn registrations(&self) -> Vec<&'a Arc<FontRegistration>> {
        let mut keys: BTreeSet<FontKey> = self.store.registrations.keys().copied().collect();
        keys.extend(self.store.history.keys());
        keys.into_iter().filter_map(|key| self.get(key)).collect()
    }
}
