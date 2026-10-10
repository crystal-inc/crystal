use std::collections::HashMap;
use std::hash::Hash;

use super::PinRegistry;

/// Pre-mutation values indexed by key and change revision.
///
/// A read at revision `p` resolves the earliest recorded change strictly after
/// `p`; when no such change exists, the owner reads its live value instead.
pub struct VersionHistory<K, V> {
    entries: HashMap<K, Vec<(u64, V)>>,
    // A completed sweep leaves every stored revision above this cutoff.
    collected_oldest: Option<u64>,
}

impl<K, V> VersionHistory<K, V>
where
    K: Eq + Hash,
{
    pub fn new() -> Self {
        Self {
            entries: HashMap::new(),
            collected_oldest: None,
        }
    }

    /// Record a pre-mutation value when at least one live pin predates it.
    pub fn record(&mut self, registry: &PinRegistry, change_revision: u64, key: K, old_value: V) {
        self.collect(registry);
        let Some(oldest) = registry.oldest_revision() else {
            return;
        };
        if oldest >= change_revision {
            return;
        }

        let versions = self.entries.entry(key).or_default();
        if versions.last().map(|(revision, _)| *revision) != Some(change_revision) {
            versions.push((change_revision, old_value));
        }
    }

    /// Capture only when a live pin lacks a recorded value for this key.
    /// Existing pins resolve the first change after their revision, so further
    /// copies are unnecessary until a pin reaches the last captured change.
    /// `change_revision` must already be allocated on this owner's clock.
    /// A pin registered concurrently after that advance has revision at least
    /// `change_revision`: it observes this mutation and needs the NEXT pre-value.
    pub(crate) fn record_lazy(
        &mut self,
        registry: &PinRegistry,
        change_revision: u64,
        key: K,
        capture: impl FnOnce() -> V,
    ) {
        self.collect(registry);
        let last_captured_revision = self
            .entries
            .get(&key)
            .and_then(|versions| versions.last())
            .map(|(revision, _)| *revision)
            .unwrap_or(0);
        if !registry.has_pin_in_range(last_captured_revision, change_revision) {
            return;
        }
        self.record(registry, change_revision, key, capture());
    }

    pub fn resolve(&self, key: &K, pin_revision: u64) -> Option<&V> {
        self.entries.get(key).and_then(|versions| {
            versions
                .iter()
                .find(|(change_revision, _)| *change_revision > pin_revision)
                .map(|(_, value)| value)
        })
    }

    /// Drop values that can no longer answer the oldest retained revision.
    pub fn collect(&mut self, registry: &PinRegistry) {
        let Some(oldest) = registry.oldest_revision() else {
            self.collected_oldest = None;
            self.entries.clear();
            return;
        };
        if self.collected_oldest == Some(oldest) {
            return;
        }
        // Invalidate before dropping values: a destructor may unwind a sweep.
        self.collected_oldest = None;
        self.entries.retain(|_, versions| {
            versions.retain(|(change_revision, _)| *change_revision > oldest);
            !versions.is_empty()
        });
        self.collected_oldest = Some(oldest);
    }

    pub fn len(&self) -> usize {
        self.entries.values().map(Vec::len).sum()
    }

    pub fn is_empty(&self) -> bool {
        self.entries.is_empty()
    }

    pub fn keys(&self) -> impl Iterator<Item = K> + '_
    where
        K: Copy,
    {
        self.entries.keys().copied()
    }
}

impl<K, V> Default for VersionHistory<K, V>
where
    K: Eq + Hash,
{
    fn default() -> Self {
        Self::new()
    }
}

#[cfg(test)]
#[path = "history_tests.rs"]
mod tests;
