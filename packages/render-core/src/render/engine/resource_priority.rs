//! Visible resources are admitted before interest-only resources. Resolve each
//! root's visibility once: membership lookup must not scale with sort comparisons.

pub(super) fn prioritize_roots(roots: &mut [u32], mut is_visible: impl FnMut(u32) -> bool) {
    roots.sort_by_cached_key(|id| (!is_visible(*id), *id));
}

#[cfg(test)]
mod tests {
    use super::prioritize_roots;
    use std::collections::HashSet;

    #[test]
    fn resource_admission_preserves_visible_first_and_id_order() {
        let mut roots = vec![9, 4, 7, 2, 1, 8];
        let visible = HashSet::from([7, 2, 8]);
        prioritize_roots(&mut roots, |id| visible.contains(&id));
        assert_eq!(roots, [2, 7, 8, 1, 4, 9]);

        // Each viewport reset must classify against its current visibility.
        prioritize_roots(&mut roots, |id| id == 9 || id == 1);
        assert_eq!(roots, [1, 9, 2, 4, 7, 8]);
        prioritize_roots(&mut roots, |_| false);
        assert_eq!(roots, [1, 2, 4, 7, 8, 9]);
    }

    #[test]
    fn resource_admission_bounds_visibility_resolution_by_root_count() {
        const COUNT: u32 = 4_096;
        // An odd multiplier permutes all IDs modulo this power of two.
        let mut roots: Vec<u32> = (0..COUNT).map(|id| id * 3_733 % COUNT).collect();
        let visible: HashSet<u32> = (0..COUNT).filter(|id| id % 3 != 0).collect();
        let mut resolutions = 0;
        prioritize_roots(&mut roots, |id| {
            resolutions += 1;
            visible.contains(&id)
        });
        assert!(
            resolutions <= roots.len(),
            "{resolutions} visibility resolutions for {} roots",
            roots.len()
        );
        let expected: Vec<u32> = (0..COUNT)
            .filter(|id| visible.contains(id))
            .chain((0..COUNT).filter(|id| !visible.contains(id)))
            .collect();
        assert_eq!(
            roots, expected,
            "resource admission cannot drop or duplicate roots"
        );
    }
}
