//! The policy receives cost and order metadata only. Cache owners keep the
//! indexed Skia objects and apply evictions after the Blood call has returned.

#[repr(C)]
pub(crate) struct Candidate {
    pub(crate) index: usize,
    pub(crate) order: u64,
    pub(crate) bytes: usize,
    pub(crate) eligible: bool,
    pub(crate) expired: bool,
}

unsafe extern "C" {
    fn crystal_resource_trim(
        entries: *const Candidate,
        entries_len: usize,
        bytes: usize,
        max_bytes: usize,
        max_count: usize,
        victims: *mut usize,
        victims_len: usize,
    ) -> usize;
    fn crystal_resource_free_snapshots(
        entries: *const Candidate,
        entries_len: usize,
        need: usize,
        victims: *mut usize,
        victims_len: usize,
    ) -> usize;
}

pub(crate) fn trim(
    candidates: &[Candidate],
    current_bytes: usize,
    byte_limit: usize,
    count_limit: usize,
) -> Vec<usize> {
    let mut victims = vec![0; candidates.len()];
    let count = crate::blood::checked(|| unsafe {
        crystal_resource_trim(
            candidates.as_ptr(),
            candidates.len(),
            current_bytes,
            byte_limit,
            count_limit,
            victims.as_mut_ptr(),
            victims.len(),
        )
    });
    assert!(count <= victims.len());
    victims.truncate(count);
    victims
}

pub(crate) fn free(candidates: &[Candidate], need: usize) -> Vec<usize> {
    let mut victims = vec![0; candidates.len()];
    let count = crate::blood::checked(|| unsafe {
        crystal_resource_free_snapshots(
            candidates.as_ptr(),
            candidates.len(),
            need,
            victims.as_mut_ptr(),
            victims.len(),
        )
    });
    assert!(count <= victims.len());
    victims.truncate(count);
    victims
}
