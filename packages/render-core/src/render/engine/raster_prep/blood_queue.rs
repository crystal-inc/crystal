//! Native handles never cross into the queue. Registration addresses only
//! identify live Arcs, and returned keys select the Rust handles to release.

use super::{AssetRegistration, Done, Key, MAX_DONE, MAX_IN_FLIGHT};
use crate::blood::checked;
use std::sync::Arc;
use std::time::{Duration, Instant};

#[repr(C)]
pub(super) struct Completion {
    key: u64,
    registration: u64,
    bytes: u64,
    pub(super) release_job: bool,
}

impl Completion {
    pub(super) fn new(key: Key, done: &Done) -> Self {
        Self {
            key: pack(key),
            registration: token(&done.registration),
            bytes: done.bytes() as u64,
            release_job: false,
        }
    }
}

#[derive(Default)]
#[repr(C)]
pub(super) struct Request {
    pub(super) failed: bool,
    pub(super) remove_result: bool,
    pub(super) current_result: bool,
    pub(super) submit: bool,
}

unsafe extern "C" {
    fn crystal_res_raster_new() -> u64;
    fn crystal_res_raster_drop(handle: u64);
    fn crystal_res_raster_forget(handle: u64, asset: u32);
    fn crystal_res_raster_clear(handle: u64);
    fn crystal_res_raster_collect(handle: u64, now: u64, results: *mut Completion, len: usize);
    fn crystal_res_raster_keep(handle: u64, key: u64, registration: u64, bytes: u64, now: u64);
    fn crystal_res_raster_finished(handle: u64, asset: u32, registration: u64, now: u64) -> bool;
    fn crystal_res_raster_request(
        handle: u64,
        key: u64,
        registration: u64,
        limit: u64,
        out: *mut Request,
    );
    fn crystal_res_raster_submitted(handle: u64, key: u64, registration: u64);
    fn crystal_res_raster_failed(handle: u64, asset: u32, registration: u64);
    fn crystal_res_raster_trim(
        handle: u64,
        now: u64,
        ttl: u64,
        byte_limit: u64,
        count_limit: u64,
        keys: *mut u64,
        len: usize,
    ) -> u64;
}

pub(super) struct Queue {
    handle: u64,
    origin: Instant,
}

impl Queue {
    pub(super) fn new() -> Self {
        Self {
            handle: checked(|| unsafe { crystal_res_raster_new() }),
            origin: Instant::now(),
        }
    }

    fn now(&self) -> u64 {
        nanos(self.origin.elapsed())
    }

    pub(super) fn forget(&mut self, asset: u32) {
        checked(|| unsafe { crystal_res_raster_forget(self.handle, asset) });
    }

    pub(super) fn clear(&mut self) {
        checked(|| unsafe { crystal_res_raster_clear(self.handle) });
    }

    pub(super) fn collect(&mut self, results: &mut [Completion]) {
        let now = self.now();
        checked(|| unsafe {
            crystal_res_raster_collect(self.handle, now, results.as_mut_ptr(), results.len())
        });
    }

    pub(super) fn keep(&mut self, key: Key, done: &Done) {
        let now = self.now();
        checked(|| unsafe {
            crystal_res_raster_keep(
                self.handle,
                pack(key),
                token(&done.registration),
                done.bytes() as u64,
                now,
            )
        });
    }

    pub(super) fn finished(&mut self, asset: u32, registration: &Arc<AssetRegistration>) -> bool {
        let now = self.now();
        checked(|| unsafe {
            crystal_res_raster_finished(self.handle, asset, token(registration), now)
        })
    }

    pub(super) fn request(&mut self, key: Key, registration: &Arc<AssetRegistration>) -> Request {
        let mut out = Request::default();
        checked(|| unsafe {
            crystal_res_raster_request(
                self.handle,
                pack(key),
                token(registration),
                MAX_IN_FLIGHT as u64,
                &mut out,
            )
        });
        out
    }

    pub(super) fn submitted(&mut self, key: Key, registration: &Arc<AssetRegistration>) {
        checked(|| unsafe {
            crystal_res_raster_submitted(self.handle, pack(key), token(registration))
        });
    }

    pub(super) fn failed(&mut self, asset: u32, registration: &Arc<AssetRegistration>) {
        checked(|| unsafe { crystal_res_raster_failed(self.handle, asset, token(registration)) });
    }

    pub(super) fn trim(
        &mut self,
        held: usize,
        ttl: Duration,
        budget: usize,
    ) -> impl Iterator<Item = Key> {
        let mut keys = vec![0; held];
        let now = self.now();
        let count = checked(|| unsafe {
            crystal_res_raster_trim(
                self.handle,
                now,
                nanos(ttl),
                budget as u64,
                MAX_DONE as u64,
                keys.as_mut_ptr(),
                keys.len(),
            )
        });
        let count = usize::try_from(count).expect("native result count");
        assert!(count <= held);
        keys.truncate(count);
        keys.into_iter().map(unpack)
    }
}

impl Drop for Queue {
    fn drop(&mut self) {
        checked(|| unsafe { crystal_res_raster_drop(self.handle) });
    }
}

fn nanos(duration: Duration) -> u64 {
    u64::try_from(duration.as_nanos()).unwrap_or(u64::MAX)
}

fn token(registration: &Arc<AssetRegistration>) -> u64 {
    Arc::as_ptr(registration).addr() as u64
}

fn pack((asset, detail): Key) -> u64 {
    (u64::from(asset) << 1) | u64::from(detail)
}

fn unpack(key: u64) -> Key {
    ((key >> 1) as u32, key & 1 != 0)
}
