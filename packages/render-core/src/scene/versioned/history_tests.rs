use super::super::{PinRegistry, ScenePin};
use super::VersionHistory;
use proptest::prelude::*;
use std::collections::{BTreeSet, HashMap};
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};

fn collect_reference(entries: &mut HashMap<u32, Vec<(u64, Option<u64>)>>, oldest: Option<u64>) {
    match oldest {
        None => entries.clear(),
        Some(oldest) => entries.retain(|_, versions| {
            versions.retain(|(revision, _)| *revision > oldest);
            !versions.is_empty()
        }),
    }
}

proptest! {
    #![proptest_config(ProptestConfig::with_cases(128))]
    #[test]
    fn cleanup_matches_reference_through_pin_lifecycles(
        steps in prop::collection::vec((0u8..8, 0usize..2, 0u32..20), 1..512)
    ) {
        let registries = [PinRegistry::new(), PinRegistry::new()];
        let mut pins = Vec::<ScenePin>::new();
        let mut history = VersionHistory::new();
        let mut reference = HashMap::<u32, Vec<(u64, Option<u64>)>>::new();
        for (step, &(action, registry_index, key)) in steps.iter().enumerate() {
            let registry = &registries[registry_index];
            match action {
                0 if pins.len() < 16 => pins.push(registry.pin()),
                1 if !pins.is_empty() => { pins.remove(key as usize % pins.len()); }
                2 => {
                    history.collect(registry);
                    collect_reference(&mut reference, registry.oldest_revision());
                }
                _ => {
                    let revision = registry.advance();
                    let value = (action != 3).then_some(step as u64);
                    history.record(registry, revision, key, value);
                    collect_reference(&mut reference, registry.oldest_revision());
                    if registry.oldest_revision().is_some_and(|oldest| oldest < revision) {
                        let versions = reference.entry(key).or_default();
                        if versions.last().map(|(r, _)| *r) != Some(revision) {
                            versions.push((revision, value));
                        }
                    }
                    // A repeated mutation record at one revision keeps its first value.
                    if action == 7 {
                        history.record(registry, revision, key, Some(u64::MAX));
                    }
                }
            }
            prop_assert_eq!(history.len(), reference.values().map(Vec::len).sum::<usize>());
            prop_assert_eq!(history.keys().collect::<BTreeSet<_>>(), reference.keys().copied().collect::<BTreeSet<_>>());
            for key in 0..20 {
                for revision in pins.iter().map(ScenePin::revision).chain([0, registry.revision(), u64::MAX]) {
                    let expected = reference.get(&key).and_then(|versions| versions.iter().find(|(r, _)| *r > revision)).map(|(_, v)| v);
                    prop_assert_eq!(history.resolve(&key, revision), expected);
                }
            }
        }
        drop(pins);
        history.collect(&registries[0]);
        prop_assert!(history.is_empty());
    }
}

#[test]
fn old_and_new_pins_resolve_their_own_value_and_release_storage() {
    let registry = PinRegistry::new();
    let mut history = VersionHistory::new();
    let initial = registry.pin();
    let first = registry.advance();
    history.record(&registry, first, 1, Some(10));
    let intermediate = registry.pin();
    let second = registry.advance();
    history.record(&registry, second, 1, None);
    assert_eq!(history.resolve(&1, initial.revision()), Some(&Some(10)));
    assert_eq!(history.resolve(&1, intermediate.revision()), Some(&None));
    drop(initial);
    history.collect(&registry);
    assert_eq!(history.len(), 1);
    assert_eq!(history.resolve(&1, intermediate.revision()), Some(&None));
    drop(intermediate);
    history.collect(&registry);
    assert!(history.is_empty());
    let later = registry.pin();
    let third = registry.advance();
    history.record(&registry, third, 1, Some(20));
    assert_eq!(history.resolve(&1, later.revision()), Some(&Some(20)));
}

struct PinOnDrop {
    registry: PinRegistry,
    pins: Arc<Mutex<Vec<ScenePin>>>,
    drops: Arc<AtomicUsize>,
    activate: bool,
}
impl Drop for PinOnDrop {
    fn drop(&mut self) {
        self.drops.fetch_add(1, Ordering::SeqCst);
        if self.activate {
            self.pins.lock().unwrap().push(self.registry.pin());
        }
    }
}

#[test]
fn no_pin_collection_clears_values_recorded_after_reentrant_pin_creation() {
    let registry = PinRegistry::new();
    let pins = Arc::new(Mutex::new(Vec::new()));
    let drops = Arc::new(AtomicUsize::new(0));
    let mut history = VersionHistory::new();
    let initial = registry.pin();
    let first = registry.advance();
    history.record(
        &registry,
        first,
        1,
        PinOnDrop {
            registry: registry.clone(),
            pins: pins.clone(),
            drops: drops.clone(),
            activate: true,
        },
    );
    drop(initial);
    registry.advance();
    history.record(
        &registry,
        3,
        2,
        PinOnDrop {
            registry: registry.clone(),
            pins: pins.clone(),
            drops: drops.clone(),
            activate: false,
        },
    );
    assert_eq!(pins.lock().unwrap().len(), 1);
    assert_eq!(history.len(), 1);
    pins.lock().unwrap().clear();
    history.collect(&registry);
    assert!(history.is_empty());
    assert_eq!(drops.load(Ordering::SeqCst), 2);
}

struct PanicOnce(Arc<AtomicBool>);
impl Drop for PanicOnce {
    fn drop(&mut self) {
        if self.0.swap(false, Ordering::SeqCst) {
            panic!("controlled history destructor");
        }
    }
}

#[test]
fn interrupted_collection_does_not_publish_a_completed_cutoff() {
    let registry = PinRegistry::new();
    let initial = registry.pin();
    let panic_once = Arc::new(AtomicBool::new(true));
    let mut history = VersionHistory::new();
    for key in 1..=2 {
        let revision = registry.advance();
        history.record(&registry, revision, key, PanicOnce(panic_once.clone()));
    }
    let current = registry.pin();
    drop(initial);
    let result =
        std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| history.collect(&registry)));
    panic_once.store(false, Ordering::SeqCst);
    assert!(result.is_err());
    history.collect(&registry);
    assert!(history.is_empty());
    drop(current);
}
