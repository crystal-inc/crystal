use std::collections::BTreeMap;
use std::sync::{Arc, Mutex, MutexGuard};

#[derive(Default)]
struct RegistryState {
    revision: u64,
    next_token: u64,
    active: BTreeMap<u64, u64>,
}

/// Shared revision clock and live-pin registry.
#[derive(Clone, Default)]
pub struct PinRegistry {
    state: Arc<Mutex<RegistryState>>,
}

impl PinRegistry {
    pub fn new() -> Self {
        Self::default()
    }

    /// Retain the current revision until the returned guard is dropped.
    pub fn pin(&self) -> ScenePin {
        let mut state = self.lock();
        let token = state.next_token;
        state.next_token = state
            .next_token
            .checked_add(1)
            .expect("scene pin token overflow");
        let revision = state.revision;
        state.active.insert(token, revision);
        ScenePin {
            registry: self.clone(),
            token,
            revision,
        }
    }

    /// Establish the revision of the mutation about to be applied.
    pub fn advance(&self) -> u64 {
        let mut state = self.lock();
        state.revision = state
            .revision
            .checked_add(1)
            .expect("scene revision overflow");
        state.revision
    }

    pub fn oldest_revision(&self) -> Option<u64> {
        self.lock().active.values().copied().min()
    }

    pub(super) fn has_pin_in_range(&self, from_inclusive: u64, to_exclusive: u64) -> bool {
        self.lock()
            .active
            .values()
            .any(|revision| from_inclusive <= *revision && *revision < to_exclusive)
    }

    pub fn revision(&self) -> u64 {
        self.lock().revision
    }

    pub(crate) fn owns(&self, pin: &ScenePin) -> bool {
        Arc::ptr_eq(&self.state, &pin.registry.state)
            && self.lock().active.get(&pin.token) == Some(&pin.revision)
    }

    fn unregister(&self, token: u64, revision: u64) {
        let mut state = self.lock();
        if state.active.get(&token) == Some(&revision) {
            state.active.remove(&token);
        }
    }

    fn lock(&self) -> MutexGuard<'_, RegistryState> {
        self.state
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
    }
}

/// A retained logical scene revision. Dropping it unregisters only its token.
pub struct ScenePin {
    registry: PinRegistry,
    token: u64,
    revision: u64,
}

impl ScenePin {
    pub fn revision(&self) -> u64 {
        self.revision
    }
}

impl Drop for ScenePin {
    fn drop(&mut self) {
        self.registry.unregister(self.token, self.revision);
    }
}
