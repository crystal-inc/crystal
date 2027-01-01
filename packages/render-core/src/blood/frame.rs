//! Synchronous borrow of the Skia painter, pending iterator and clock. No Rust
//! object layout crosses the boundary and Blood cannot retain the callbacks.
use super::{checked, CallbackHost};
use crate::render::{Clock, FrameType};

unsafe extern "C" {
    fn crystal_run_frame(host: usize, budget_ms: f64, tile_limit: usize, cost_limit: u32) -> bool;
}

struct Host<'a> {
    clock: &'a dyn Clock,
    admit: &'a mut dyn FnMut(usize, f64) -> bool,
    paint_next: &'a mut dyn FnMut() -> Option<usize>,
    cost: &'a dyn Fn() -> u32,
}

pub(crate) fn run(
    budget_ms: f64,
    clock: &impl Clock,
    max_tiles: usize,
    max_cost: u32,
    read_cost: impl Fn() -> u32,
    mut admit: impl FnMut(usize, f64) -> bool,
    mut paint_next: impl FnMut() -> Option<usize>,
) -> FrameType {
    let mut host = CallbackHost::new(Host {
        clock,
        admit: &mut admit,
        paint_next: &mut paint_next,
        cost: &read_cost,
    });
    // SAFETY: crystal_run_frame borrows the handle synchronously, calling one
    // service method at a time on this thread. No callback outlives this call.
    let full = checked(|| unsafe {
        crystal_run_frame(
            std::ptr::from_mut(&mut host) as usize,
            budget_ms,
            max_tiles,
            max_cost,
        )
    });
    host.finish();
    if full {
        FrameType::Full
    } else {
        FrameType::Partial
    }
}

// Never unwind Rust through a foreign stack. Once a callback fails, stop
// consulting the host and return control to the caller to resume unwinding.
fn invoke<T: Default>(handle: usize, callback: impl FnOnce(&mut Host<'_>) -> T) -> T {
    // SAFETY: only FrameHost in frame.blood calls these private symbols, with
    // the unmodified handle lent by run. It never aliases two host borrows.
    let host = unsafe { &mut *(handle as *mut CallbackHost<Host<'_>>) };
    host.invoke(callback)
}

#[no_mangle]
extern "C" fn crystal_frame_now(handle: usize) -> f64 {
    invoke(handle, |host| host.clock.now_ms())
}

#[no_mangle]
extern "C" fn crystal_frame_admit(handle: usize, items: usize, start: f64) -> bool {
    invoke(handle, |host| (host.admit)(items, start))
}

#[no_mangle]
extern "C" fn crystal_frame_paint_next(handle: usize, count: &mut usize) -> bool {
    invoke(handle, |host| match (host.paint_next)() {
        Some(tiles) => {
            *count = tiles;
            true
        }
        None => false,
    })
}

#[no_mangle]
extern "C" fn crystal_frame_cost(handle: usize) -> u32 {
    invoke(handle, |host| (host.cost)())
}
