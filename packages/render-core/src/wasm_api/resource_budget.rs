//! Synchronous canvas-only quota capability. Surfaceless measurement has no RenderState.
use super::state::{with_state_detached, with_state_mut};
use render_core::resource_budget::ResourceBudgetSnapshot;
static mut SNAPSHOT: [f64; 13] = [0.0; 13];
fn integer(value: f64) -> Option<u64> {
    (value.is_finite() && value > 0.0 && value.fract() == 0.0 && value <= 9_007_199_254_740_991.0)
        .then_some(value as u64)
}
fn pack(snapshot: ResourceBudgetSnapshot) -> *const f64 {
    unsafe {
        SNAPSHOT = [
            snapshot.reference_bytes as f64,
            snapshot.cap_bytes as f64,
            snapshot.cache_limit_bytes as f64,
            snapshot.tile_pool_bytes as f64,
            snapshot.cpu_decoded_limit_bytes as f64,
            snapshot.retained_text_limit_bytes as f64,
            snapshot.context_budgeted_bytes as f64,
            snapshot.context_purgeable_bytes as f64,
            snapshot.external_effect_bytes as f64,
            snapshot.cpu_encoded_bytes_estimate as f64,
            snapshot.cpu_rgba_bytes_estimate as f64,
            snapshot.revision as f64,
            render_core::resource_budget::MINIMUM_CAP_BYTES as f64,
        ];
    }
    (&raw const SNAPSHOT).cast::<f64>()
}
#[no_mangle]
pub extern "C" fn claim_resource_budget(generation: f64) -> *const f64 {
    let Some(generation) = integer(generation) else {
        return std::ptr::null();
    };
    with_state_mut(|state| {
        state
            .and_then(|state| state.claim_resource_budget(generation).ok())
            .map_or(std::ptr::null(), pack)
    })
}
#[no_mangle]
pub extern "C" fn read_resource_budget(generation: f64) -> *const f64 {
    let Some(generation) = integer(generation) else {
        return std::ptr::null();
    };
    with_state_mut(|state| {
        state
            .and_then(|state| state.read_resource_budget(generation).ok())
            .map_or(std::ptr::null(), pack)
    })
}
#[no_mangle]
pub extern "C" fn set_resource_budget(
    generation: f64,
    revision: f64,
    cap_bytes: f64,
) -> *const f64 {
    let (Some(generation), Some(revision), Some(cap)) =
        (integer(generation), integer(revision), integer(cap_bytes))
    else {
        return std::ptr::null();
    };
    if cap > usize::MAX as u64 {
        return std::ptr::null();
    }
    // Limit changes and handle drops can synchronously re-enter browser graphics.
    with_state_detached(|state| {
        state
            .and_then(|state| {
                state
                    .apply_resource_budget(generation, revision, cap as usize)
                    .ok()
            })
            .map_or(std::ptr::null(), pack)
    })
}
#[no_mangle]
pub extern "C" fn discard_derived_resources(generation: f64) -> *const f64 {
    let Some(generation) = integer(generation) else {
        return std::ptr::null();
    };
    with_state_detached(|state| {
        state
            .and_then(|state| state.discard_derived_resources(generation).ok())
            .map_or(std::ptr::null(), pack)
    })
}
