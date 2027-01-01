use std::collections::HashSet;

use super::{ShapesPool, ROOT_PARENT};

unsafe extern "C" {
    fn crystal_scene_capture_ancestors(
        pool: u64,
        first: u32,
        root: u32,
        size: u64,
        capture_variants: bool,
        sink: u64,
    );
    fn crystal_scene_owning_variants(pool: u64, id: u32, root: u32, size: u64, sink: u64);
    fn crystal_scene_dependent_variant_roots(pool: u64, state: u64, size: u64, root_parent: u32);
    fn crystal_scene_collect_removal(state: u64);
}

struct AncestorOutput<'a> {
    ancestors: &'a mut Vec<u32>,
    variants: &'a mut Vec<u32>,
}

#[no_mangle]
unsafe extern "C" fn crystal_scene_is_variant(pool: u64, id: u32) -> bool {
    // SAFETY: the topology export holds an immutable pool borrow for the call.
    let pool = unsafe { &*(pool as *const ShapesPool) };
    pool.is_variant_key(id)
}

#[no_mangle]
unsafe extern "C" fn crystal_scene_append_ancestor(sink: u64, id: u32) {
    // SAFETY: the synchronous export calls back with its exclusive output handle.
    let output = unsafe { &mut *(sink as *mut AncestorOutput<'_>) };
    output.ancestors.push(id);
}

#[no_mangle]
unsafe extern "C" fn crystal_scene_append_variant(sink: u64, id: u32) {
    // SAFETY: the synchronous export calls back with its exclusive output handle.
    let output = unsafe { &mut *(sink as *mut AncestorOutput<'_>) };
    output.variants.push(id);
}

impl ShapesPool {
    pub(crate) fn capture_ancestors(
        &self,
        start: u32,
        ancestors: &mut Vec<u32>,
        variants: Option<&mut Vec<u32>>,
    ) {
        let capture_variants = variants.is_some();
        let mut unused = Vec::new();
        let mut output = AncestorOutput {
            ancestors,
            variants: variants.unwrap_or(&mut unused),
        };
        // SAFETY: Blood borrows this pool and uses the exclusive output
        // synchronously via the callbacks above. The handles cannot escape.
        crate::blood::checked(|| unsafe {
            crystal_scene_capture_ancestors(
                self as *const Self as u64,
                start,
                ROOT_PARENT,
                self.len() as u64,
                capture_variants,
                &mut output as *mut AncestorOutput<'_> as u64,
            )
        });
    }

    pub fn owning_variants_of(&self, id: u32) -> Vec<u32> {
        let mut variants = Vec::new();
        let mut unused = Vec::new();
        let mut output = AncestorOutput {
            ancestors: &mut unused,
            variants: &mut variants,
        };
        // SAFETY: the source and output are disjoint, live until return, and
        // accessed during this call only.
        crate::blood::checked(|| unsafe {
            crystal_scene_owning_variants(
                self as *const Self as u64,
                id,
                ROOT_PARENT,
                self.len() as u64,
                &mut output as *mut AncestorOutput<'_> as u64,
            )
        });
        variants
    }
}

struct DependencyState<'a> {
    pool: &'a ShapesPool,
    retained_root: &'a dyn Fn(u32) -> bool,
    stale: HashSet<u32>,
    pending: Vec<u32>,
    completed: HashSet<u32>,
    path: Vec<u32>,
}

#[no_mangle]
unsafe extern "C" fn crystal_scene_dependency_next(state: u64) -> u64 {
    // SAFETY: the synchronous export holds exclusive access to this state.
    let state = unsafe { &mut *(state as *mut DependencyState<'_>) };
    state
        .pending
        .pop()
        .map_or(0, |id| (1 << 32) | u64::from(id))
}

#[no_mangle]
unsafe extern "C" fn crystal_scene_dependency_candidate(state: u64, id: u32) -> bool {
    // SAFETY: the synchronous export keeps the state and its borrows alive.
    let state = unsafe { &*(state as *const DependencyState<'_>) };
    state.pool.is_variant_key(id) || (state.retained_root)(id)
}

#[no_mangle]
unsafe extern "C" fn crystal_scene_dependency_mark_stale(state: u64, id: u32) {
    // SAFETY: the synchronous export holds exclusive access to this state.
    let state = unsafe { &mut *(state as *mut DependencyState<'_>) };
    if state.stale.insert(id) {
        state.pending.extend(state.pool.instances_of(id));
    }
}

#[no_mangle]
unsafe extern "C" fn crystal_scene_dependency_has_witness(state: u64, id: u32) -> bool {
    // SAFETY: the synchronous export keeps the state and its borrows alive.
    let state = unsafe { &*(state as *const DependencyState<'_>) };
    state.completed.contains(&id)
}

#[no_mangle]
unsafe extern "C" fn crystal_scene_dependency_visit_parent(state: u64, id: u32) {
    // SAFETY: the synchronous export holds exclusive access to this state.
    let state = unsafe { &mut *(state as *mut DependencyState<'_>) };
    state.path.push(id);
}

#[no_mangle]
unsafe extern "C" fn crystal_scene_dependency_settle_path(state: u64, complete: bool) {
    // SAFETY: the synchronous export holds exclusive access to this state.
    let state = unsafe { &mut *(state as *mut DependencyState<'_>) };
    if complete {
        state.completed.extend(state.path.drain(..));
    } else {
        state.path.clear();
    }
}

pub(crate) fn dependent_variant_roots(
    pool: &ShapesPool,
    changed: impl IntoIterator<Item = u32>,
    known_roots: impl IntoIterator<Item = u32>,
    retained_root: impl Fn(u32) -> bool,
) -> HashSet<u32> {
    let stale: HashSet<u32> = known_roots.into_iter().collect();
    let mut pending: Vec<u32> = changed.into_iter().collect();
    for &root in &stale {
        pending.extend(pool.instances_of(root));
    }
    let mut state = DependencyState {
        pool,
        retained_root: &retained_root,
        stale,
        pending,
        completed: HashSet::new(),
        path: Vec::new(),
    };
    // SAFETY: Blood accesses the immutable pool and the separate, exclusively
    // owned traversal state synchronously through their opaque handles.
    crate::blood::checked(|| unsafe {
        crystal_scene_dependent_variant_roots(
            pool as *const ShapesPool as u64,
            &mut state as *mut DependencyState<'_> as u64,
            pool.len() as u64,
            ROOT_PARENT,
        )
    });
    state.stale
}

struct RemovalState<'a> {
    pool: &'a ShapesPool,
    pending: Vec<u32>,
    visited: HashSet<u32>,
    removed: Vec<u32>,
}

#[no_mangle]
unsafe extern "C" fn crystal_scene_removal_next(state: u64) -> u64 {
    // SAFETY: the export holds this state exclusively until it returns.
    let state = unsafe { &mut *(state as *mut RemovalState<'_>) };
    state
        .pending
        .pop()
        .map_or(0, |id| (1 << 32) | u64::from(id))
}

#[no_mangle]
unsafe extern "C" fn crystal_scene_removal_record_new(state: u64, id: u32) -> bool {
    // SAFETY: the export holds this state exclusively until it returns.
    let state = unsafe { &mut *(state as *mut RemovalState<'_>) };
    if !state.visited.insert(id) {
        return false;
    }
    state.removed.push(id);
    true
}

#[no_mangle]
unsafe extern "C" fn crystal_scene_removal_queue_children(state: u64, id: u32) {
    // SAFETY: the export holds this state exclusively until it returns.
    let state = unsafe { &mut *(state as *mut RemovalState<'_>) };
    state.pending.extend_from_slice(state.pool.children_of(id));
}

impl ShapesPool {
    pub(in super::super) fn removal_order(&self, id: u32) -> Vec<u32> {
        let mut state = RemovalState {
            pool: self,
            pending: vec![id],
            visited: HashSet::new(),
            removed: Vec::new(),
        };
        // SAFETY: Blood holds an opaque handle solely for synchronous
        // callbacks on the live traversal state.
        crate::blood::checked(|| unsafe {
            crystal_scene_collect_removal(&mut state as *mut RemovalState<'_> as u64)
        });
        state.removed
    }
}
