// Child-list reordering. `reorder_children` replaces a parent's ordered child
// ids and reports the MINIMAL moved set, the complement of the longest
// increasing subsequence of old indices, so a REORDER re-tiles only the ids
// that actually crossed a sibling (O(1) for a front-bump, not O(children)).
// A sibling `impl ShapesPool` block + the pure LIS helper it uses.

use std::collections::HashMap;
#[cfg(not(feature = "blood"))]
use std::collections::HashSet;

use super::ShapesPool;

impl ShapesPool {
    /// Replace `parent`'s ordered child list with `ids` after validating the id
    /// SETS are equal (same members, no duplicates, nothing added or missing:
    /// a REORDER never changes membership, only order). Returns `None` without
    /// mutating on a mismatched set so the caller can fail fast (BadReorder).
    ///
    /// On success returns `Some(moved)`: the MINIMAL set of ids that actually
    /// changed relative order. A REORDER is paint-order only: a node's world
    /// position/tile membership is untouched, but its z-order among overlapping
    /// siblings shifts, so only the moved ids' subtrees need to re-rasterize.
    ///
    /// The moved set is the COMPLEMENT of the longest sub-sequence of ids that
    /// kept their relative order (the LIS over old indices, the classic
    /// "minimum moves to reorder"). This matters: a full-list REORDER that bumps
    /// the LAST root to the FRONT shifts EVERY other id's absolute index by one
    /// (a naive index-equality diff would flag all ~2000 of them) but their
    /// relative order is unchanged, so only the ONE bumped node actually crossed
    /// anything. The bumped node is the only id outside the LIS, so `moved` is a
    /// single id and the caller re-tiles O(1), not O(roots) (the 9b.2 fix for the
    /// 67 ms full-root-reorder blocker).
    pub fn reorder_children(&mut self, parent: u32, ids: &[u32]) -> Option<Vec<u32>> {
        let current = self.children_of(parent);
        if current.len() != ids.len() {
            return None;
        }
        // Map each id to its OLD index; a missing id (or a duplicate, which would
        // make two `ids` entries claim one old slot) means the sets aren't equal:
        // fail fast without mutating, matching BadReorder.
        let old_index: HashMap<u32, usize> =
            current.iter().enumerate().map(|(i, id)| (*id, i)).collect();
        let moved = reordered_moved(&old_index, ids)?;
        let change_revision = self.begin_change();
        self.capture_children_before(change_revision, parent);
        if !ids.is_empty() {
            self.by_parent.insert(parent, ids.to_vec());
            for (position, &id) in ids.iter().enumerate() {
                self.child_orders.insert(id, (parent, position));
            }
        }
        Some(moved)
    }
}

#[cfg(feature = "blood")]
unsafe extern "C" {
    fn crystal_scene_reorder_moved(
        old_positions: *const u64,
        len: usize,
        ordered_ids: *const u32,
        ordered_len: usize,
        moved: *mut u32,
        moved_len: usize,
    ) -> i64;
}

#[cfg(feature = "blood")]
fn reordered_moved(old_index: &HashMap<u32, usize>, ids: &[u32]) -> Option<Vec<u32>> {
    let old_positions: Vec<u64> = ids
        .iter()
        .map(|id| old_index.get(id).map_or(u64::MAX, |&index| index as u64))
        .collect();
    let mut moved = vec![0; ids.len()];
    // SAFETY: the three buffers are disjoint, equally sized slices. Blood
    // writes at most one moved ID per input position.
    let count = crate::blood::checked(|| unsafe {
        crystal_scene_reorder_moved(
            old_positions.as_ptr(),
            old_positions.len(),
            ids.as_ptr(),
            ids.len(),
            moved.as_mut_ptr(),
            moved.len(),
        )
    });
    let count = usize::try_from(count).ok()?;
    moved.truncate(count);
    Some(moved)
}

#[cfg(not(feature = "blood"))]
fn reordered_moved(old_index: &HashMap<u32, usize>, ids: &[u32]) -> Option<Vec<u32>> {
    let mut seq = Vec::with_capacity(ids.len());
    let mut seen: HashSet<u32> = HashSet::with_capacity(ids.len());
    for id in ids {
        let Some(&oi) = old_index.get(id) else {
            return None; // foreign id
        };
        if !seen.insert(*id) {
            return None; // duplicate
        }
        seq.push(oi);
    }
    // `seq` is now a permutation of 0..len. Ids whose old index lies on a
    // longest INCREASING subsequence kept their relative order; everything
    // else moved. Re-tile only the movers.
    let kept = longest_increasing_subsequence_positions(&seq);
    let moved: Vec<u32> = ids
        .iter()
        .enumerate()
        .filter(|(i, _)| !kept.contains(i))
        .map(|(_, id)| *id)
        .collect();
    Some(moved)
}

#[cfg(not(feature = "blood"))]
/// Positions (indices into `seq`) of one longest STRICTLY-INCREASING subsequence.
/// `seq` is a permutation of `0..seq.len()` (the new order's elements keyed by
/// their old index), so a longest increasing run is the largest set of ids that
/// kept their relative order: its COMPLEMENT is the minimal "moved" set a REORDER
/// must re-tile. O(n log n) patience sorting with predecessor links.
fn longest_increasing_subsequence_positions(seq: &[usize]) -> HashSet<usize> {
    let n = seq.len();
    let mut result = HashSet::new();
    if n == 0 {
        return result;
    }
    // `tails[k]` = index (into `seq`) of the smallest tail of an increasing
    // subsequence of length k+1. `prev[i]` links each element to the predecessor
    // that extended its subsequence, for reconstruction.
    let mut tails: Vec<usize> = Vec::with_capacity(n);
    let mut prev: Vec<Option<usize>> = vec![None; n];
    for i in 0..n {
        // Binary-search the first tail whose value is >= seq[i] (strict LIS).
        let mut lo = 0usize;
        let mut hi = tails.len();
        while lo < hi {
            let mid = (lo + hi) / 2;
            if seq[tails[mid]] < seq[i] {
                lo = mid + 1;
            } else {
                hi = mid;
            }
        }
        prev[i] = if lo > 0 { Some(tails[lo - 1]) } else { None };
        if lo == tails.len() {
            tails.push(i);
        } else {
            tails[lo] = i;
        }
    }
    // Walk the predecessor chain from the longest subsequence's tail.
    let mut cur = tails.last().copied();
    while let Some(i) = cur {
        result.insert(i);
        cur = prev[i];
    }
    result
}
