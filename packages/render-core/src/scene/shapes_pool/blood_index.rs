//! The live hierarchy is allocated and mutated by Blood. The Rust renderer
//! borrows its shared C-layout index for lookups and ordered child iteration.

use std::collections::HashSet;

use super::ROOT_PARENT;

#[repr(C)]
pub(super) struct Entry {
    key: u64,
    order: u64,
    children: u64,
    child_count: u64,
    parent: u32,
    _visible: bool,
}

#[derive(Default)]
#[repr(C)]
struct IndexView {
    buckets: u64,
    count: u64,
    membership_revision: u64,
}

#[derive(Default)]
#[repr(C)]
struct RemovalView {
    ids: u64,
    count: u64,
}

#[repr(C)]
struct TopologyLink {
    id: u32,
    parent: u32,
    visible: bool,
}

/// The uncommitted links of confirmed new nodes in one bulk delta.
#[derive(Default)]
pub(crate) struct BulkTopologyLinks {
    links: Vec<TopologyLink>,
    pending_parents: HashSet<u32>,
}

impl BulkTopologyLinks {
    pub(super) fn contains_parent(&self, id: u32) -> bool {
        self.pending_parents.contains(&id)
    }

    pub(super) fn push(&mut self, id: u32, parent: u32, visible: bool) {
        self.links.push(TopologyLink {
            id,
            parent,
            visible,
        });
        if parent != ROOT_PARENT {
            self.pending_parents.insert(parent);
        }
    }

    pub(super) fn full(&self) -> bool {
        self.links.len() >= 64
    }
}

unsafe extern "C" {
    fn crystal_scene_topology_create(out: *mut IndexView) -> u64;
    fn crystal_scene_topology_drop(handle: u64) -> bool;
    fn crystal_scene_topology_clear(handle: u64, out: *mut IndexView) -> bool;
    fn crystal_scene_topology_upsert(
        handle: u64,
        id: u32,
        parent: u32,
        visible: bool,
        out: *mut IndexView,
    ) -> bool;
    fn crystal_scene_topology_reveals(
        buckets: *const Entry,
        bucket_count: usize,
        root: u32,
        size: u64,
        changed: *mut u32,
        changed_count: usize,
    ) -> u64;
    fn crystal_scene_topology_append_batch(
        handle: u64,
        links: *const TopologyLink,
        count: usize,
        out: *mut IndexView,
    ) -> bool;
    fn crystal_scene_topology_reorder_plan(
        buckets: *const Entry,
        bucket_count: usize,
        parent: u32,
        ids: *const u32,
        count: usize,
        moved: *mut u32,
        moved_count: usize,
    ) -> i64;
    fn crystal_scene_topology_commit_reorder(
        handle: u64,
        parent: u32,
        ids: *const u32,
        count: usize,
        out: *mut IndexView,
    ) -> bool;
    fn crystal_scene_topology_plan_remove(handle: u64, id: u32, out: *mut RemovalView) -> bool;
    fn crystal_scene_topology_commit_remove(handle: u64, out: *mut IndexView) -> bool;
    fn crystal_scene_topology_parent_cycle(
        buckets: *const Entry,
        bucket_count: usize,
        child: u32,
        parent: u32,
        root: u32,
        size: u64,
        steps: *mut u64,
    ) -> bool;
    fn crystal_scene_topology_ancestors(
        buckets: *const Entry,
        bucket_count: usize,
        first: u32,
        root: u32,
        size: u64,
        include_first_root: bool,
        out: *mut u32,
        out_len: usize,
    ) -> u64;
}

// These leaf callbacks expose pointer values. They have no state and perform
// no Rust operation that can panic. Blood retains the storage in its box.
#[no_mangle]
extern "C" fn crystal_scene_topology_bucket_address(buckets: *const Entry, _len: usize) -> u64 {
    buckets as u64
}

#[no_mangle]
extern "C" fn crystal_scene_topology_id_address(ids: *const u32, _len: usize) -> u64 {
    ids as u64
}

pub(super) struct Topology {
    // Blood's shared box is portable between threads. Rust serializes all
    // mutation through the unique borrow of the owning ShapesPool.
    handle: u64,
    view: Option<IndexView>,
}

impl Topology {
    pub(super) fn new() -> Self {
        let mut view = IndexView::default();
        // SAFETY: the initialized result is exclusively borrowed by Blood.
        let handle = crate::blood::checked(|| unsafe { crystal_scene_topology_create(&mut view) });
        assert_ne!(handle, 0, "allocate Blood scene topology");
        Self {
            handle,
            view: Some(view),
        }
    }

    fn view(&self) -> &IndexView {
        self.view
            .as_ref()
            .expect("Blood scene topology invalidated")
    }

    pub(super) fn buckets(&self) -> &[Entry] {
        let view = self.view();
        // SAFETY: the shared box owns the live allocation. Any Blood export
        // that can reallocate or alter it requires exclusive access to self.
        unsafe { std::slice::from_raw_parts(view.buckets as *const Entry, view.count as usize) }
    }

    fn lookup(&self, id: u32) -> Option<&Entry> {
        let buckets = self.buckets();
        let key = u64::from(id) + 1;
        let mask = buckets.len() - 1;
        // Keep this initial bucket and probe sequence in sync with Blood's
        // topology writer. Tombstones preserve the probe chain after removal.
        let mut index = (((key ^ (key >> 16)) * 0x9e37_79b1) as usize) & mask;
        loop {
            let entry = &buckets[index];
            match entry.key {
                0 => return None,
                found if found == key => return Some(entry),
                _ => index = (index + 1) & mask,
            }
        }
    }

    fn children(entry: &Entry) -> &[u32] {
        if entry.child_count == 0 {
            return &[];
        }
        // SAFETY: each entry's span belongs to the same Blood box and is
        // updated before any mutation returns. Its borrow cannot outlive the
        // table borrow or overlap a mutating export.
        unsafe {
            std::slice::from_raw_parts(entry.children as *const u32, entry.child_count as usize)
        }
    }

    pub(super) fn children_of(&self, id: u32) -> &[u32] {
        self.lookup(id).map_or(&[], Self::children)
    }

    pub(super) fn child_order(&self, id: u32) -> Option<(u32, usize)> {
        let entry = self.lookup(id)?;
        (entry.order != u64::MAX).then_some((entry.parent, entry.order as usize))
    }

    pub(super) fn child_lists(&self) -> impl Iterator<Item = (u32, &[u32])> {
        self.buckets()
            .iter()
            .filter(|entry| entry.child_count != 0)
            .map(|entry| ((entry.key - 1) as u32, Self::children(entry)))
    }

    pub(super) fn membership_revision(&self) -> u64 {
        self.view().membership_revision
    }

    fn mutate(&mut self, call: impl FnOnce(u64, &mut IndexView) -> bool) {
        // An export that traps may already have reallocated the old view.
        self.view = None;
        let mut next = IndexView::default();
        assert!(
            call(self.handle, &mut next),
            "invalid Blood scene topology handle"
        );
        self.view = Some(next);
    }

    pub(super) fn clear(&mut self) {
        // SAFETY: mutation holds exclusive access and refreshes the view.
        self.mutate(|handle, out| {
            crate::blood::checked(|| unsafe { crystal_scene_topology_clear(handle, out) })
        });
    }

    pub(super) fn upsert(&mut self, id: u32, parent: u32, visible: bool) {
        // SAFETY: mutation holds exclusive access and refreshes the view.
        self.mutate(|handle, out| {
            crate::blood::checked(|| unsafe {
                crystal_scene_topology_upsert(handle, id, parent, visible, out)
            })
        });
    }

    pub(super) fn append_batch(&mut self, pending: &mut BulkTopologyLinks) {
        if pending.links.is_empty() {
            return;
        }
        let mut links = std::mem::take(&mut pending.links);
        pending.pending_parents.clear();
        // SAFETY: Rust proved these are new acyclic links and lends their
        // initialized command span separately from the index's output view.
        self.mutate(|handle, out| {
            crate::blood::checked(|| unsafe {
                crystal_scene_topology_append_batch(handle, links.as_ptr(), links.len(), out)
            })
        });
        links.clear();
        pending.links = links;
    }

    pub(super) fn keep_shown(&self, changed: &mut Vec<u32>, scene_len: usize) {
        if changed.is_empty() {
            return;
        }
        let slots = self.buckets();
        // SAFETY: the live index and writable changes are separate spans.
        let count = crate::blood::checked(|| unsafe {
            crystal_scene_topology_reveals(
                slots.as_ptr(),
                slots.len(),
                ROOT_PARENT,
                scene_len as u64,
                changed.as_mut_ptr(),
                changed.len(),
            )
        });
        changed.truncate(count as usize);
    }

    pub(super) fn plan_reorder(&self, parent: u32, ids: &[u32]) -> Option<Vec<u32>> {
        let slots = self.buckets();
        let mut moved = vec![0; ids.len()];
        // SAFETY: the topology and order are immutable, and moved is separate.
        let count = crate::blood::checked(|| unsafe {
            crystal_scene_topology_reorder_plan(
                slots.as_ptr(),
                slots.len(),
                parent,
                ids.as_ptr(),
                ids.len(),
                moved.as_mut_ptr(),
                moved.len(),
            )
        });
        moved.truncate(usize::try_from(count).ok()?);
        Some(moved)
    }

    pub(super) fn commit_reorder(&mut self, parent: u32, ids: &[u32]) {
        // SAFETY: the validated IDs are separate from the topology and out.
        self.mutate(|handle, out| {
            crate::blood::checked(|| unsafe {
                crystal_scene_topology_commit_reorder(handle, parent, ids.as_ptr(), ids.len(), out)
            })
        });
    }

    pub(super) fn plan_remove(&mut self, id: u32) -> Vec<u32> {
        let mut removed = RemovalView::default();
        // SAFETY: Blood writes only its private removal scratch and the output.
        let ok = crate::blood::checked(|| unsafe {
            crystal_scene_topology_plan_remove(self.handle, id, &mut removed)
        });
        assert!(ok, "invalid Blood scene topology handle");
        if removed.count == 0 {
            return Vec::new();
        }
        // SAFETY: the live box retains the scratch allocation until the next
        // removal operation. Copy immediately for the pool's public result.
        unsafe { std::slice::from_raw_parts(removed.ids as *const u32, removed.count as usize) }
            .to_vec()
    }

    pub(super) fn commit_remove(&mut self) {
        // SAFETY: mutation holds exclusive access and refreshes the view.
        self.mutate(|handle, out| {
            crate::blood::checked(|| unsafe { crystal_scene_topology_commit_remove(handle, out) })
        });
    }

    pub(super) fn parent_cycle(
        &self,
        id: u32,
        parent: u32,
        scene_len: usize,
        steps: &mut u64,
    ) -> bool {
        let slots = self.buckets();
        // SAFETY: Blood reads the live index, and steps is separate.
        crate::blood::checked(|| unsafe {
            crystal_scene_topology_parent_cycle(
                slots.as_ptr(),
                slots.len(),
                id,
                parent,
                ROOT_PARENT,
                scene_len as u64,
                steps,
            )
        })
    }

    pub(super) fn append_ancestors(
        &self,
        first: u32,
        scene_len: usize,
        include_first_root: bool,
        out: &mut Vec<u32>,
    ) {
        if first == ROOT_PARENT && !include_first_root {
            return;
        }
        let slots = self.buckets();
        let read = |out: &mut [u32]| {
            // SAFETY: the shared table and output slice are live and disjoint.
            crate::blood::checked(|| unsafe {
                crystal_scene_topology_ancestors(
                    slots.as_ptr(),
                    slots.len(),
                    first,
                    ROOT_PARENT,
                    scene_len as u64,
                    include_first_root,
                    out.as_mut_ptr(),
                    out.len(),
                )
            }) as usize
        };
        let mut prefix = [0; 64];
        let count = read(&mut prefix);
        if count <= prefix.len() {
            out.extend_from_slice(&prefix[..count]);
        } else {
            let offset = out.len();
            out.resize(offset + count, 0);
            assert_eq!(read(&mut out[offset..]), count);
        }
    }
}

impl Drop for Topology {
    fn drop(&mut self) {
        // SAFETY: the owner is being dropped with no outstanding borrows.
        let ok = crate::blood::checked(|| unsafe { crystal_scene_topology_drop(self.handle) });
        assert!(ok, "invalid Blood scene topology handle");
    }
}
