//! Image preparation on the host's worker (`render::engine::raster_prep::remote`).
//!
//! The canvas module: `raster_prep_enable_remote` once the worker is up, then
//! after each frame `raster_prep_take_jobs` (records of
//! `raster_prep_job_words` words) and `raster_prep_take_retired`, and
//! `raster_prep_complete` with each answer. The worker's module, the same
//! build, never initialises a canvas: it keeps sources with
//! `raster_prep_service_put` and answers jobs with `raster_prep_service_run`.

use render_core::render::engine::raster_prep::remote;
use std::cell::RefCell;

thread_local! {
    /// What the last `take` handed out, readable until the next one.
    static JOBS: RefCell<Vec<u32>> = const { RefCell::new(Vec::new()) };
    static RETIRED: RefCell<Vec<u32>> = const { RefCell::new(Vec::new()) };
    static RESULT: RefCell<Vec<u8>> = const { RefCell::new(Vec::new()) };
    /// The buffer the host is copying a worker's answer into, by ticket.
    static ANSWER: RefCell<Option<(u32, skia_safe::Data)>> = const { RefCell::new(None) };
}

fn serial(low: u32, high: u32) -> u64 {
    u64::from(low) | (u64::from(high) << 32)
}

#[no_mangle]
pub extern "C" fn raster_prep_enable_remote(on: u32) {
    remote::enable(on != 0);
}

#[no_mangle]
pub extern "C" fn raster_prep_job_words() -> usize {
    remote::JOB_WORDS
}

/// The records posted since the last call; `raster_prep_jobs_len` words.
#[no_mangle]
pub extern "C" fn raster_prep_take_jobs() -> *const u32 {
    JOBS.with_borrow_mut(|jobs| {
        *jobs = remote::take_jobs();
        jobs.as_ptr()
    })
}

#[no_mangle]
pub extern "C" fn raster_prep_jobs_len() -> usize {
    JOBS.with_borrow(Vec::len)
}

/// Serials (low/high word pairs) of registrations gone since the last call;
/// `raster_prep_retired_len` words.
#[no_mangle]
pub extern "C" fn raster_prep_take_retired() -> *const u32 {
    RETIRED.with_borrow_mut(|retired| {
        *retired = remote::take_retired();
        retired.as_ptr()
    })
}

#[no_mangle]
pub extern "C" fn raster_prep_retired_len() -> usize {
    RETIRED.with_borrow(Vec::len)
}

/// Where the host copies the worker's `len`-byte answer to `ticket`, before
/// `raster_prep_complete`. The prepared image keeps these bytes as they are,
/// so the answer is copied into the module once.
#[no_mangle]
pub extern "C" fn raster_prep_answer_buffer(ticket: u32, len: usize) -> *mut u8 {
    // Skia owns the buffer; the host writes it through this address while
    // Rust holds no reference to it.
    let data = skia_safe::Data::new_zero_initialized(len);
    let pointer = data.as_bytes().as_ptr().cast_mut();
    ANSWER.with_borrow_mut(|answer| *answer = Some((ticket, data)));
    pointer
}

/// The worker answered `ticket`: with the bytes the host copied into
/// `raster_prep_answer_buffer`, or with none when its bytes do not decode.
#[no_mangle]
pub extern "C" fn raster_prep_complete(ticket: u32) {
    let result = ANSWER.with_borrow_mut(|answer| match answer.take() {
        Some((owner, data)) if owner == ticket => Some(data),
        _ => None,
    });
    remote::complete(ticket, result);
}

/// `ticket` will get no answer: the worker is gone. Its asset is prepared
/// again, inline once `raster_prep_enable_remote(0)`.
#[no_mangle]
pub extern "C" fn raster_prep_abandon(ticket: u32) {
    remote::abandon(ticket);
}

/// Prepare every job still handed over here and now, for a synchronous
/// settle that cannot wait for the worker's answers.
#[no_mangle]
pub extern "C" fn raster_prep_finish_here() {
    remote::finish_here();
}

/// Free the last answer once the host has copied it.
#[no_mangle]
pub extern "C" fn raster_prep_result_release() {
    RESULT.with_borrow_mut(|result| *result = Vec::new());
}

/// Whether the worker holds the bytes of the registration `low`/`high` names.
#[no_mangle]
pub extern "C" fn raster_prep_service_has(low: u32, high: u32) -> u32 {
    u32::from(remote::service_has(serial(low, high)))
}

/// Keep the `len` encoded bytes at `ptr` for the registration `low`/`high`.
#[no_mangle]
pub extern "C" fn raster_prep_service_put(low: u32, high: u32, ptr: *const u8, len: usize) {
    if ptr.is_null() || len == 0 {
        return;
    }
    let bytes = unsafe { std::slice::from_raw_parts(ptr, len) }.to_vec();
    remote::service_put(serial(low, high), bytes);
}

#[no_mangle]
pub extern "C" fn raster_prep_service_forget(low: u32, high: u32) {
    remote::service_forget(serial(low, high));
}

/// Run the job record at `ptr`. Answers a pointer to the result bytes
/// (`raster_prep_result_len` long, valid until the next run), or null when it
/// prepared nothing.
#[no_mangle]
pub extern "C" fn raster_prep_service_run(ptr: *const u32) -> *const u8 {
    if ptr.is_null() {
        return std::ptr::null();
    }
    let record = unsafe { std::slice::from_raw_parts(ptr, remote::JOB_WORDS) };
    // Free the last answer before this job decodes.
    RESULT.with_borrow_mut(|result| *result = Vec::new());
    let answer = remote::service_run(record);
    RESULT.with_borrow_mut(|result| match answer {
        Some(bytes) => {
            *result = bytes;
            result.as_ptr()
        }
        None => {
            result.clear();
            std::ptr::null()
        }
    })
}

#[no_mangle]
pub extern "C" fn raster_prep_result_len() -> usize {
    RESULT.with_borrow(Vec::len)
}
