use std::collections::{BTreeSet, HashMap};
use std::ops::Deref;
use std::sync::Arc;

use crate::scene::versioned::{PinRegistry, ScenePin, VersionHistory};
use crate::text::fonts::{FontFlags, FontStore};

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
}

pub struct FontRegistration {
    key: FontKey,
    bytes: Arc<[u8]>,
    family_alias: Arc<str>,
    alias: Arc<str>,
    flags: u8,
}

impl FontRegistration {
    pub(crate) fn new(key: FontKey, bytes: Vec<u8>, flags: u8) -> Self {
        let style = if key.style == 1 { "italic" } else { "normal" };
        let family_alias: Arc<str> =
            format!("{}-{}-{style}", key.family_id, key.weight).into();
        let alias: Arc<str> = if key.face_id == key.family_id {
            family_alias.clone()
        } else {
            format!("{family_alias}@{}", key.face_id).into()
        };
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
        FontFlags {
            is_fallback: self.flags & 1 != 0,
            is_emoji: self.flags & 2 != 0,
        }
    }
}

pub(crate) struct FontResourceStore {
    cache: FontStore,
    registrations: HashMap<FontKey, Arc<FontRegistration>>,
    history: VersionHistory<FontKey, Option<Arc<FontRegistration>>>,
    pin_registry: PinRegistry,
}

impl FontResourceStore {
    #[cfg(test)]
    pub(crate) fn with_pin_registry(pin_registry: PinRegistry) -> Self {
        Self {
            cache: FontStore::new(),
            registrations: HashMap::new(),
            history: VersionHistory::new(),
            pin_registry,
        }
    }

    pub(crate) fn with_bundled(pin_registry: PinRegistry) -> Self {
        Self {
            cache: FontStore::with_bundled(),
            registrations: HashMap::new(),
            history: VersionHistory::new(),
            pin_registry,
        }
    }

    pub(crate) fn register(&mut self, registration: Arc<FontRegistration>) -> bool {
        if !self.cache.register_family_face(
            registration.bytes(),
            registration.family_alias(),
            registration.alias(),
            registration.is_canonical(),
            registration.font_flags(),
        ) {
            return false;
        }
        self.record_and_replace(registration);
        true
    }

    fn record_and_replace(&mut self, registration: Arc<FontRegistration>) {
        let key = registration.key();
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

    pub(crate) fn export_snapshot(&self, pin: &ScenePin) -> FontStore {
        let mut snapshot = FontStore::with_bundled();
        for registration in self.pinned(pin).registrations() {
            snapshot.register_family_face(
                registration.bytes(),
                registration.family_alias(),
                registration.alias(),
                registration.is_canonical(),
                registration.font_flags(),
            );
        }
        snapshot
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

    pub fn registrations(&self) -> Vec<&'a Arc<FontRegistration>> {
        let mut keys: BTreeSet<FontKey> = self.store.registrations.keys().copied().collect();
        keys.extend(self.store.history.keys());
        keys.into_iter().filter_map(|key| self.get(key)).collect()
    }
}
