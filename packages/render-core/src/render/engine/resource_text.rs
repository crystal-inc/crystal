//! Effective text continuation owned by the current ResourceNeeds generation.
//! Paragraphs remain in RenderState::text_override_layout; this owns identities
//! and work only. A terminal failure selects existing inline/base fallback.
use std::collections::{HashMap, HashSet, VecDeque};

use super::resource_occurrence::ResourceOccurrenceCursor;
use super::text_overrides::{
    effective_override_text_job_with_working_bytes, effective_override_text_key,
    EffectiveOverrideTextOccurrence, EffectiveOverrideTextWorkingBytes, ExportOverrideTextJob,
};
use super::OverrideTextLayoutCache;
use crate::render::text::{effective_layout_box, OccurrenceTextLayoutKey};
use crate::scene::modifiers::Modifiers;
use crate::scene::paint_data::AutoResize;
use crate::scene::shapes_pool::ShapeSource;
use std::hash::{Hash, Hasher};

type TextKey = (u32, OccurrenceTextLayoutKey);

/// A proof for one observed consumer, not another paragraph cache. Distinct
/// original boxes can temporarily share a key under one source-id modifier.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
struct ObservedText {
    key: TextKey,
    unmodified_w: u32,
    unmodified_h: u32,
    auto_resize: AutoResize,
}

impl Hash for ObservedText {
    fn hash<H: Hasher>(&self, state: &mut H) {
        self.key.hash(state);
        self.unmodified_w.hash(state);
        self.unmodified_h.hash(state);
        std::mem::discriminant(&self.auto_resize).hash(state);
    }
}

impl ObservedText {
    fn new(key: TextKey, cursor: &ResourceOccurrenceCursor, auto_resize: AutoResize) -> Self {
        let (w, h) = cursor.text_box(&Modifiers::new());
        Self {
            key,
            unmodified_w: w.to_bits(),
            unmodified_h: h.to_bits(),
            auto_resize,
        }
    }

    fn box_current(&self, modifiers: &Modifiers) -> bool {
        let (w, h) = effective_layout_box(
            self.auto_resize,
            (
                f32::from_bits(self.unmodified_w),
                f32::from_bits(self.unmodified_h),
            ),
            modifiers.box_dims(self.key.0),
        );
        w.to_bits() == self.key.1.box_w && h.to_bits() == self.key.1.box_h
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) enum TextFailure {
    PayloadOverflow,
    MissingInput,
}

#[derive(Default)]
pub(super) struct EffectiveTextNeeds {
    pub(super) jobs: VecDeque<ExportOverrideTextJob>,
    /// Exact dependencies discovered in this generation, including its selected
    /// snapshot representatives. Not paragraph storage and not a second cache.
    pub(super) required: HashMap<u32, HashSet<TextKey>>,
    seen: HashSet<TextKey>,
    pub(super) failed_roots: HashMap<u32, TextFailure>,
    pub(super) failed_keys: HashSet<TextKey>,
    /// Observed ownership survives camera departures like image users do;
    /// an offscreen cached tile can still consume its paragraph on reentry.
    retained_users: HashMap<u32, HashSet<ObservedText>>,
    pub(super) newly_observed_roots: HashSet<u32>,
    pub(super) paint_pending: bool,
    published: bool,
}

impl EffectiveTextNeeds {
    pub(super) fn restart(
        &mut self,
        pool: &dyn ShapeSource,
        modifiers: &Modifiers,
        layouts: &mut OverrideTextLayoutCache,
        inputs_changed: bool,
    ) {
        if inputs_changed {
            // Source revisions fix authored inputs; modifiers can only replace
            // this source's local paragraph dimensions. Retire proof-invalid edges
            // even when the previous root never reached its completion boundary.
            let mut removed_consumer = false;
            self.retained_users.retain(|root, edges| {
                let previous_len = edges.len();
                edges.retain(|edge| {
                    edge.key.1.inputs_current(pool, edge.key.0) && edge.box_current(modifiers)
                });
                let keep_root = pool.get(*root).is_some() && !edges.is_empty();
                removed_consumer |= edges.len() != previous_len || !keep_root;
                keep_root
            });
            // Every admitted paragraph has an observed consumer. Without a
            // removed consumer this operation cannot orphan a cached layout.
            if removed_consumer {
                self.retain_observed_layouts(layouts);
            }
        }
        self.jobs.clear();
        self.required.clear();
        self.seen.clear();
        self.failed_roots.clear();
        self.failed_keys.clear();
        self.published = false;
        self.newly_observed_roots.clear();
        self.paint_pending = false;
    }

    /// A new generation over the same inputs that keeps what the `kept` roots
    /// discovered: their required paragraphs, failures, and the queued layout
    /// of those paragraphs. Everything else is discovered again.
    pub(super) fn restart_keeping(&mut self, kept: &HashSet<u32>) {
        self.required.retain(|root, _| kept.contains(root));
        self.failed_roots.retain(|root, _| kept.contains(root));
        self.seen = self.required.values().flatten().copied().collect();
        let seen = &self.seen;
        self.jobs.retain(|job| seen.contains(&(job.node, job.key)));
        self.failed_keys.retain(|key| seen.contains(key));
        self.published = false;
        self.paint_pending = false;
    }

    pub(super) fn fail(&mut self, root: u32, reason: TextFailure) {
        self.failed_roots.insert(root, reason);
    }

    fn observe(&mut self, root: u32, edge: ObservedText) {
        let key = edge.key;
        self.required.entry(root).or_default().insert(key);
        // Like image users, publish newly observed consumers immediately while
        // retaining old edges until a completed generation replaces them.
        if self.retained_users.entry(root).or_default().insert(edge) {
            self.newly_observed_roots.insert(root);
        }
    }

    /// Identity is sufficient for cache/duplicate hits. Do not rescan a cached
    /// paragraph's remaining payload on every camera or geometry-plan rebuild.
    pub(super) fn reuse_identity(
        &mut self,
        root: u32,
        cursor: &ResourceOccurrenceCursor,
        pool: &dyn ShapeSource,
        modifiers: &Modifiers,
        layouts: &OverrideTextLayoutCache,
    ) -> bool {
        let Some(text) = cursor.text(pool) else {
            return false;
        };
        let Some(key) = effective_override_text_key(
            pool,
            &EffectiveOverrideTextOccurrence {
                node: cursor.source_id,
                text,
                box_size: cursor.text_box(modifiers),
                source: cursor.text_source,
                stroke: cursor.text_stroke(),
            },
        )
        .map(|key| (cursor.source_id, key)) else {
            return false;
        };
        if layouts.contains_key(&key) || self.seen.contains(&key) {
            self.observe(root, ObservedText::new(key, cursor, text.auto_resize));
            true
        } else {
            false
        }
    }

    pub(super) fn admit(
        &mut self,
        root: u32,
        cursor: &ResourceOccurrenceCursor,
        working_bytes: usize,
        pool: &dyn ShapeSource,
        modifiers: &Modifiers,
        layouts: &OverrideTextLayoutCache,
    ) {
        let Some(text) = cursor.text(pool) else {
            self.fail(root, TextFailure::MissingInput);
            return;
        };
        let Some(job) = effective_override_text_job_with_working_bytes(
            pool,
            &EffectiveOverrideTextOccurrence {
                node: cursor.source_id,
                text,
                box_size: cursor.text_box(modifiers),
                source: cursor.text_source,
                stroke: cursor.text_stroke(),
            },
            EffectiveOverrideTextWorkingBytes {
                base: working_bytes,
                component_text: cursor.component_text_bytes(),
            },
        ) else {
            self.fail(root, TextFailure::PayloadOverflow);
            return;
        };
        let key = (job.node, job.key);
        self.observe(root, ObservedText::new(key, cursor, text.auto_resize));
        if self.seen.insert(key) && !layouts.contains_key(&key) {
            self.jobs.push_back(job);
        }
    }

    #[cfg(test)]
    pub(super) fn test_retention_edges(&self) -> (usize, usize) {
        (
            self.required.values().map(HashSet::len).sum(),
            self.retained_users.values().map(HashSet::len).sum(),
        )
    }

    fn retain_observed_layouts(&self, layouts: &mut OverrideTextLayoutCache) {
        let retained: HashSet<_> = self
            .retained_users
            .values()
            .flat_map(|edges| edges.iter().map(|edge| edge.key))
            .collect();
        layouts.retain(|key, _| retained.contains(key));
    }

    pub(super) fn add_arrival_roots(&self, arrived: &HashSet<TextKey>, roots: &mut HashSet<u32>) {
        roots.extend(self.retained_users.iter().filter_map(|(root, keys)| {
            keys.iter()
                .any(|edge| arrived.contains(&edge.key))
                .then_some(*root)
        }));
    }

    pub(super) fn uses_only_owned_text(&self, root: u32) -> bool {
        use crate::render::text::{OccurrenceComponentValuesSource, OccurrenceTextSource};
        self.retained_users.get(&root).is_some_and(|edges| {
            !edges.is_empty()
                && edges.iter().all(|edge| match edge.key.1.source {
                    OccurrenceTextSource::Base { .. } => false,
                    OccurrenceTextSource::Normalized { owner, .. }
                    | OccurrenceTextSource::Component {
                        values:
                            OccurrenceComponentValuesSource::Shape { owner }
                            | OccurrenceComponentValuesSource::Record { owner, .. },
                        ..
                    } => owner == root,
                })
        })
    }

    pub(super) fn root_ready(&self, root: u32, layouts: &OverrideTextLayoutCache) -> bool {
        !self.failed_roots.contains_key(&root)
            && self.required.get(&root).is_none_or(|keys| {
                keys.iter().all(|key| {
                    !self.failed_keys.contains(key)
                        && layouts
                            .get(key)
                            .is_some_and(crate::render::text::text_paints_ready)
                })
            })
    }

    /// Whether no paragraph `root` needs is still to come: each is laid out
    /// with its paints, or failed and will not arrive.
    pub(super) fn root_settled(&self, root: u32, layouts: &OverrideTextLayoutCache) -> bool {
        self.required.get(&root).is_none_or(|keys| {
            keys.iter().all(|key| {
                self.failed_keys.contains(key)
                    || layouts
                        .get(key)
                        .is_some_and(crate::render::text::text_paints_ready)
            })
        })
    }

    pub(super) fn pending(&self) -> bool {
        !self.jobs.is_empty() || self.paint_pending
    }

    /// Publish/prune only a complete generation. Retain current-revision
    /// offscreen owners so camera reentry can use the existing paragraph cache.
    pub(super) fn publish(
        &mut self,
        roots: &[u32],
        pool: &dyn ShapeSource,
        layouts: &mut OverrideTextLayoutCache,
    ) {
        if self.published || self.pending() {
            return;
        }
        let mut removed_consumer = false;
        self.retained_users.retain(|root, keys| {
            let previous_len = keys.len();
            keys.retain(|edge| edge.key.1.inputs_current(pool, edge.key.0));
            let keep_root = pool.get(*root).is_some() && !keys.is_empty();
            removed_consumer |= keys.len() != previous_len || !keep_root;
            keep_root
        });
        for root in roots {
            if let Some(keys) = self.required.get(root) {
                if let Some(edges) = self.retained_users.get_mut(root) {
                    let previous_len = edges.len();
                    edges.retain(|edge| keys.contains(&edge.key));
                    removed_consumer |= edges.len() != previous_len;
                }
            } else {
                removed_consumer |= self.retained_users.remove(root).is_some();
            }
        }
        if removed_consumer {
            self.retain_observed_layouts(layouts);
        }
        self.published = true;
    }
}

pub(super) fn layout_limit() -> usize {
    let limit = super::text_nodes::MAX_TEXT_LAYOUTS_PER_FRAME as usize;
    #[cfg(test)]
    {
        TEST_LAYOUT_LIMIT.with(|test_limit| limit.min(test_limit.get()))
    }
    #[cfg(not(test))]
    {
        limit
    }
}

#[cfg(test)]
thread_local! {
    static TEST_LAYOUT_LIMIT: std::cell::Cell<usize> = const { std::cell::Cell::new(usize::MAX) };
}

#[cfg(test)]
pub(super) fn with_test_layout_limit<T>(limit: usize, body: impl FnOnce() -> T) -> T {
    struct Restore(usize);
    impl Drop for Restore {
        fn drop(&mut self) {
            TEST_LAYOUT_LIMIT.set(self.0);
        }
    }
    let _restore = Restore(TEST_LAYOUT_LIMIT.replace(limit));
    body()
}

pub(super) fn discovery_limit() -> usize {
    #[cfg(test)]
    {
        TEST_DISCOVERY_LIMIT.with(|limit| 8192.min(limit.get()))
    }
    #[cfg(not(test))]
    {
        8192
    }
}

#[cfg(test)]
thread_local! {
    static TEST_DISCOVERY_LIMIT: std::cell::Cell<usize> = const { std::cell::Cell::new(usize::MAX) };
    static TEST_MATERIALIZATION_ATTEMPTS: std::cell::Cell<usize> = const { std::cell::Cell::new(0) };
    static TEST_TEXT_PAYLOAD_STEPS: std::cell::Cell<usize> = const { std::cell::Cell::new(0) };
}
#[cfg(test)]
pub(super) fn record_test_materialization_attempt() {
    TEST_MATERIALIZATION_ATTEMPTS.set(TEST_MATERIALIZATION_ATTEMPTS.get() + 1);
}
#[cfg(test)]
pub(super) fn record_test_text_payload_step() {
    TEST_TEXT_PAYLOAD_STEPS.set(TEST_TEXT_PAYLOAD_STEPS.get() + 1);
}
#[cfg(test)]
pub(super) fn test_work_counts() -> (usize, usize) {
    (
        TEST_MATERIALIZATION_ATTEMPTS.get(),
        TEST_TEXT_PAYLOAD_STEPS.get(),
    )
}
#[cfg(test)]
pub(super) fn with_test_discovery_limit<T>(limit: usize, body: impl FnOnce() -> T) -> T {
    struct Restore(usize);
    impl Drop for Restore {
        fn drop(&mut self) {
            TEST_DISCOVERY_LIMIT.set(self.0);
        }
    }
    let _restore = Restore(TEST_DISCOVERY_LIMIT.replace(limit));
    body()
}

#[cfg(test)]
mod retirement_tests {
    use super::*;
    use crate::render::text::OccurrenceTextSource;

    fn edge(original: (f32, f32), mode: AutoResize, modifiers: &Modifiers) -> ObservedText {
        let (w, h) = effective_layout_box(mode, original, modifiers.box_dims(11));
        ObservedText {
            key: (
                11,
                OccurrenceTextLayoutKey::new(
                    7,
                    OccurrenceTextSource::Base { node: 11 },
                    w,
                    h,
                    None,
                ),
            ),
            unmodified_w: original.0.to_bits(),
            unmodified_h: original.1.to_bits(),
            auto_resize: mode,
        }
    }

    #[test]
    fn retirement_rejects_changed_box_but_keeps_unrelated_modifiers() {
        let original = edge((120.0, 40.0), AutoResize::Fixed, &Modifiers::new());
        let mut modifiers = Modifiers::new();
        modifiers.set_modifier(11, 30.0, 20.0);
        modifiers.set_corner(11, [8.0; 4]);
        modifiers.set_box(999, 0.0, 0.0, 300.0, 200.0, 0.0, 0.0, false);
        assert!(original.box_current(&modifiers));
        modifiers.set_box(11, 0.0, 0.0, 119.0, 40.0, 0.0, 0.0, false);
        assert!(!original.box_current(&modifiers));
    }

    #[test]
    fn retirement_keeps_distinct_original_boxes_when_modifier_collapses_keys() {
        let mut modifiers = Modifiers::new();
        modifiers.set_box(11, 0.0, 0.0, 80.0, 40.0, 0.0, 0.0, false);
        let a = edge((80.0, 40.0), AutoResize::Fixed, &modifiers);
        let b = edge((120.0, 40.0), AutoResize::Fixed, &modifiers);
        assert_eq!(a.key, b.key);
        let mut witnesses = HashSet::from([a, b]);
        assert_eq!(witnesses.len(), 2);
        modifiers.clean();
        witnesses.retain(|witness| witness.box_current(&modifiers));
        assert_eq!(witnesses, HashSet::from([a]));
    }

    #[test]
    fn retirement_uses_shared_auto_width_height_and_signed_zero_semantics() {
        let mut modifiers = Modifiers::new();
        let automatic = edge((120.0, 40.0), AutoResize::AutoWidth, &modifiers);
        modifiers.set_box(11, 0.0, 0.0, 250.0, 40.0, 0.0, 0.0, false);
        assert!(automatic.box_current(&modifiers));
        modifiers.set_box(11, 0.0, 0.0, 250.0, 41.0, 0.0, 0.0, false);
        assert!(!automatic.box_current(&modifiers));
        let signed = edge((-0.0, 40.0), AutoResize::Fixed, &Modifiers::new());
        assert!(signed.box_current(&Modifiers::new()));
        modifiers.set_box(11, 0.0, 0.0, 0.0, 40.0, 0.0, 0.0, false);
        assert!(!signed.box_current(&modifiers));
    }
}
