use crate::blood::checked;

#[derive(Default)]
#[repr(C)]
pub(super) struct Decision {
    pub(super) count: u64,
    pub(super) retained: bool,
}

unsafe extern "C" {
    fn crystal_res_retained_text_new(entries: u64, bytes: u64) -> u64;
    fn crystal_res_retained_text_drop(handle: u64);
    fn crystal_res_retained_text_clear(handle: u64);
    fn crystal_res_retained_text_take(handle: u64, id: u32) -> bool;
    fn crystal_res_retained_text_insert(
        handle: u64,
        id: u32,
        bytes: u64,
        victims: *mut u32,
        victims_len: usize,
        decision: *mut Decision,
    );
    fn crystal_res_retained_text_limit(
        handle: u64,
        bytes: u64,
        victims: *mut u32,
        victims_len: usize,
    ) -> u64;
}

pub(super) struct Policy(u64);

impl Policy {
    pub(super) fn new(entries: usize, bytes: usize) -> Self {
        Self(checked(|| unsafe {
            crystal_res_retained_text_new(entries as u64, bytes as u64)
        }))
    }

    pub(super) fn take(&mut self, id: u32) -> bool {
        checked(|| unsafe { crystal_res_retained_text_take(self.0, id) })
    }

    pub(super) fn clear(&mut self) {
        checked(|| unsafe { crystal_res_retained_text_clear(self.0) });
    }

    pub(super) fn insert(&mut self, id: u32, bytes: usize, victims: &mut [u32]) -> Decision {
        let mut decision = Decision::default();
        checked(|| unsafe {
            crystal_res_retained_text_insert(
                self.0,
                id,
                bytes as u64,
                victims.as_mut_ptr(),
                victims.len(),
                &mut decision,
            )
        });
        decision
    }

    pub(super) fn limit(&mut self, bytes: usize, victims: &mut [u32]) -> u64 {
        checked(|| unsafe {
            crystal_res_retained_text_limit(
                self.0,
                bytes as u64,
                victims.as_mut_ptr(),
                victims.len(),
            )
        })
    }
}

impl Drop for Policy {
    fn drop(&mut self) {
        checked(|| unsafe { crystal_res_retained_text_drop(self.0) });
    }
}
