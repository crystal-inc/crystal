//! Paragraphs that left the paint working set remain reusable until their inputs
//! change or retention pressure evicts them. The active map is pinned separately:
//! evicting visible paragraphs would keep a large document's layout drain alive
//! forever. These limits bound the EXTRA offscreen cache, not total text memory.

use std::collections::{BTreeMap, HashMap};

use crate::render::text::CachedText;

const MAX_RETAINED_ENTRIES: usize = 4096;
const MAX_RETAINED_WORKING_BYTES: usize = 256 * 1024 * 1024;

struct Entry {
    layout: CachedText,
    working_bytes: usize,
    retired_at: u64,
}

/// Oldest departure is evicted first. Reactivation removes an entry; its next
/// departure starts a new lifetime. Immutable readbacks do not pin cold text.
/// The charge uses text_layout_working_bytes' conservative input allowance for
/// opaque SkParagraph allocations, not a measurement of their native heap.
pub(super) struct RetainedTextLayouts {
    entries: HashMap<u32, Entry>,
    order: BTreeMap<u64, u32>,
    working_bytes: usize,
    next_retirement: u64,
    max_entries: usize,
    max_working_bytes: usize,
}

impl Default for RetainedTextLayouts {
    fn default() -> Self {
        Self::with_limits(MAX_RETAINED_ENTRIES, MAX_RETAINED_WORKING_BYTES)
    }
}

impl RetainedTextLayouts {
    fn with_limits(max_entries: usize, max_working_bytes: usize) -> Self {
        Self {
            entries: HashMap::new(),
            order: BTreeMap::new(),
            working_bytes: 0,
            next_retirement: 0,
            max_entries,
            max_working_bytes,
        }
    }

    #[cfg(debug_assertions)]
    pub(super) fn len(&self) -> usize {
        self.entries.len()
    }

    pub(super) fn get(&self, id: u32) -> Option<&CachedText> {
        self.entries.get(&id).map(|entry| &entry.layout)
    }

    pub(super) fn take(&mut self, id: u32) -> Option<CachedText> {
        let entry = self.entries.remove(&id)?;
        self.order.remove(&entry.retired_at);
        self.working_bytes -= entry.working_bytes;
        Some(entry.layout)
    }

    pub(super) fn insert(&mut self, id: u32, mut layout: CachedText, working_bytes: usize) {
        self.take(id);
        crate::render::text::release_text_paints(&mut layout);
        // A single oversized paragraph remains valid while active but must not
        // displace every reusable cold paragraph when it leaves the viewport.
        if self.max_entries == 0 || working_bytes > self.max_working_bytes {
            return;
        }
        while self.entries.len() >= self.max_entries
            || self.working_bytes > self.max_working_bytes - working_bytes
        {
            let oldest = *self
                .order
                .first_key_value()
                .expect("nonempty retained cache")
                .1;
            self.take(oldest);
        }
        let retired_at = self.next_retirement;
        self.next_retirement += 1;
        self.working_bytes += working_bytes;
        self.order.insert(retired_at, id);
        self.entries.insert(
            id,
            Entry {
                layout,
                working_bytes,
                retired_at,
            },
        );
    }

    pub(super) fn set_working_byte_limit(&mut self, bytes: usize) {
        self.max_working_bytes = bytes;
        while self.working_bytes > bytes {
            let oldest = *self
                .order
                .first_key_value()
                .expect("nonempty retained cache")
                .1;
            self.take(oldest);
        }
    }
    pub(super) fn clear(&mut self) {
        self.entries.clear();
        self.order.clear();
        self.working_bytes = 0;
        self.next_retirement = 0;
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::render::engine::text_nodes::{layout_text_batch, testing, TextLayoutBatch};
    use crate::scene::modifiers::Modifiers;

    fn layouts() -> HashMap<u32, CachedText> {
        let (pool, fonts) = testing::five_text_nodes();
        let mut result = HashMap::new();
        layout_text_batch(
            &pool,
            &fonts,
            &Modifiers::new(),
            &HashMap::new(),
            TextLayoutBatch {
                candidates: &[1, 2, 3, 4, 5],
                destination: &mut result,
                deadline_ms: f64::INFINITY,
                max_layouts: 5,
                min_progress: 1,
                hard_extra_ms: f64::INFINITY,
            },
            || 0.0,
        );
        result
    }

    #[test]
    fn both_entry_and_byte_pressure_evict_oldest_departures() {
        for (entry_cap, byte_cap) in [(2, 100), (100, 20)] {
            let mut source = layouts();
            let mut retained = RetainedTextLayouts::with_limits(entry_cap, byte_cap);
            retained.insert(1, source.remove(&1).unwrap(), 10);
            retained.insert(2, source.remove(&2).unwrap(), 10);
            let reused = retained.take(1).unwrap();
            retained.insert(1, reused, 10); // most recently active now
            retained.insert(3, source.remove(&3).unwrap(), 10);
            assert!(retained.get(1).is_some());
            assert!(retained.get(2).is_none());
            assert!(retained.get(3).is_some());
            assert_eq!(retained.working_bytes, 20);
            assert_eq!(retained.entries.len(), retained.order.len());
        }
    }

    #[test]
    fn oversized_entries_are_not_retained_and_clear_reclaims_accounting() {
        let mut source = layouts();
        let mut retained = RetainedTextLayouts::with_limits(2, 20);
        retained.insert(1, source.remove(&1).unwrap(), 10);
        retained.insert(2, source.remove(&2).unwrap(), 21);
        assert!(retained.get(1).is_some());
        assert!(retained.get(2).is_none());
        assert_eq!(retained.working_bytes, 10);
        retained.clear();
        assert!(retained.get(1).is_none());
        assert_eq!(retained.working_bytes, 0);
        assert!(retained.order.is_empty());
    }
}
