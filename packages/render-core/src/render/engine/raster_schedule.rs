//! Synchronous Skia adapter for Blood's paint queue. Admission never pops a
//! rejected item. No reference into the renderer is retained between frames.
use super::frame_admission::WorkCost;
use super::{MAX_SAVE_LAYERS_PER_FRAME, MAX_TILE_BAKES_PER_FRAME};
use crate::blood::{checked, CallbackHost};
use crate::render::{Clock, FrameType};
use crate::tiles::pending::{PendingTiles, TileBatch};

#[repr(C)]
struct Queue {
    cost: WorkCost,
    budget_ms: f64,
    remaining: u64,
    limit: u64,
    layer_limit: u32,
    force_first: bool,
    painted: u64,
}

#[derive(Default)]
#[repr(C)]
struct Receipt {
    duration_ms: f64,
    layers: u32,
}

unsafe extern "C" {
    fn crystal_raster_drain(host: usize, queue: &mut Queue) -> bool;
}

struct Raster<'a> {
    clock: &'a dyn Clock,
    draw: &'a mut dyn FnMut(&mut Receipt) -> u64,
}

fn invoke<T: Default>(handle: usize, f: impl FnOnce(&mut Raster<'_>) -> T) -> T {
    // SAFETY: the sole owner is suspended in crystal_raster_drain below.
    let host = unsafe { &mut *(handle as *mut CallbackHost<Raster<'_>>) };
    host.invoke(f)
}

#[no_mangle]
extern "C" fn crystal_raster_clock(handle: usize) -> f64 {
    invoke(handle, |host| host.clock.now_ms())
}

#[no_mangle]
extern "C" fn crystal_raster_draw(handle: usize, receipt: &mut Receipt) -> u64 {
    invoke(handle, |host| (host.draw)(receipt))
}

pub(super) fn drain(
    pending: &mut PendingTiles,
    budget_ms: f64,
    clock: &impl Clock,
    cost: &std::cell::Cell<WorkCost>,
    force_first: bool,
    items: &std::cell::Cell<usize>,
    mut paint: impl FnMut(TileBatch) -> bool,
) -> FrameType {
    #[cfg(debug_assertions)]
    let _scope = crate::diagnostics::functions::Scope::enter(
        crate::diagnostics::functions::Function::TileBatch,
    );
    let mut queue = Queue {
        cost: cost.get(),
        budget_ms,
        remaining: pending.len() as u64,
        limit: MAX_TILE_BAKES_PER_FRAME.max(1) as u64,
        layer_limit: MAX_SAVE_LAYERS_PER_FRAME,
        force_first,
        painted: 0,
    };
    let mut batches = pending.batches();
    let mut draw = |receipt: &mut Receipt| {
        let Some(batch) = batches.next() else {
            return 0;
        };
        let start = clock.now_ms();
        let continuation = paint(batch);
        receipt.duration_ms = clock.now_ms() - start;
        receipt.layers = if continuation {
            u32::MAX
        } else {
            crate::render::paint::save_layer_count()
        };
        batch.len() as u64
    };
    let mut host = CallbackHost::new(Raster {
        clock,
        draw: &mut draw,
    });
    // SAFETY: Blood holds only a scoped handle, and callbacks are serialized.
    let full = checked(|| unsafe {
        crystal_raster_drain(std::ptr::from_mut(&mut host) as usize, &mut queue)
    });
    host.finish();
    cost.set(queue.cost);
    items.set(queue.painted as usize);
    if full {
        FrameType::Full
    } else {
        FrameType::Partial
    }
}
