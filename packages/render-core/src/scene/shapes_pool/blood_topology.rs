use std::collections::HashSet;

use super::super::blood_index::Entry;
use super::{ShapesPool, ROOT_PARENT};
use crate::blood::CallbackHost;

unsafe extern "C" {
    fn crystal_scene_dependent_variant_roots(
        buckets: *const Entry,
        bucket_count: usize,
        changed: *const u32,
        changed_count: usize,
        known: *const u32,
        known_count: usize,
        host: u64,
        size: u64,
        root: u32,
    );
}

impl ShapesPool {
    pub(crate) fn capture_ancestors(
        &self,
        start: u32,
        ancestors: &mut Vec<u32>,
        variants: Option<&mut Vec<u32>>,
    ) {
        let offset = ancestors.len();
        self.topology
            .append_ancestors(start, self.len(), false, ancestors);
        if let Some(variants) = variants {
            variants.extend(
                ancestors[offset..]
                    .iter()
                    .copied()
                    .filter(|&id| self.is_variant_key(id)),
            );
        }
    }

    pub fn owning_variants_of(&self, id: u32) -> Vec<u32> {
        let mut variants = Vec::new();
        self.topology
            .append_ancestors(id, self.len(), true, &mut variants);
        variants.retain(|&id| self.is_variant_key(id));
        variants
    }
}

#[derive(Default)]
#[repr(C)]
struct ReverseUses {
    address: u64,
    count: u64,
}

struct DependencyState<'a> {
    pool: &'a ShapesPool,
    retained_root: &'a dyn Fn(u32) -> bool,
    reverse_uses: Vec<u32>,
    stale: HashSet<u32>,
}

#[no_mangle]
unsafe extern "C" fn crystal_scene_dependency_candidate(host: u64, id: u32) -> u8 {
    // SAFETY: this synchronous callback exclusively borrows its live host.
    let host = unsafe { &mut *(host as *mut CallbackHost<DependencyState<'_>>) };
    host.invoke(|state| {
        if state.pool.is_variant_key(id) || (state.retained_root)(id) {
            2
        } else {
            1
        }
    })
}

#[no_mangle]
unsafe extern "C" fn crystal_scene_dependency_reverse_uses(
    host: u64,
    id: u32,
    out: *mut ReverseUses,
) -> bool {
    // SAFETY: this synchronous callback exclusively borrows its live host.
    let host = unsafe { &mut *(host as *mut CallbackHost<DependencyState<'_>>) };
    host.invoke(|state| {
        state.reverse_uses.clear();
        if let Some(instances) = state.pool.instances_by_variant.get(&id) {
            state.reverse_uses.extend(instances.iter().copied());
        }
        // SAFETY: Blood consumes this borrowed scratch before invoking another
        // callback. The result points to its initialized, disjoint out parameter.
        unsafe {
            out.write(ReverseUses {
                address: state.reverse_uses.as_ptr() as u64,
                count: state.reverse_uses.len() as u64,
            });
        }
        true
    })
}

#[no_mangle]
unsafe extern "C" fn crystal_scene_dependency_finish(host: u64, ids: *const u32, count: usize) {
    // SAFETY: this synchronous callback exclusively borrows its live host.
    let host = unsafe { &mut *(host as *mut CallbackHost<DependencyState<'_>>) };
    host.invoke(|state| {
        if count != 0 {
            // SAFETY: the Blood-owned output slice is live until this callback returns.
            let roots = unsafe { std::slice::from_raw_parts(ids, count) };
            state.stale.extend(roots.iter().copied());
        }
    });
}

pub(crate) fn dependent_variant_roots(
    pool: &ShapesPool,
    changed: impl IntoIterator<Item = u32>,
    known_roots: impl IntoIterator<Item = u32>,
    retained_root: impl Fn(u32) -> bool,
) -> HashSet<u32> {
    let changed: Vec<u32> = changed.into_iter().collect();
    let known: Vec<u32> = known_roots.into_iter().collect();
    if changed.is_empty() && known.is_empty() {
        return HashSet::new();
    }
    let buckets = pool.topology.buckets();
    let mut host = CallbackHost::new(DependencyState {
        pool,
        retained_root: &retained_root,
        reverse_uses: Vec::new(),
        stale: HashSet::new(),
    });
    // SAFETY: the index, seeds and host are borrowed only during this call.
    crate::blood::checked(|| unsafe {
        crystal_scene_dependent_variant_roots(
            buckets.as_ptr(),
            buckets.len(),
            changed.as_ptr(),
            changed.len(),
            known.as_ptr(),
            known.len(),
            std::ptr::from_mut(&mut host) as u64,
            pool.len() as u64,
            ROOT_PARENT,
        )
    });
    host.finish().stale
}
