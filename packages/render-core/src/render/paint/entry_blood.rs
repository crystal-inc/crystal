//! Native scene, clock and atlas operations for Blood's authored unit loops.

use std::ops::Range;
use std::time::{Duration, Instant};

use skia_safe::{gpu::DirectContext, Canvas, Matrix};

use super::{region_unit_at, ActivePath, PaintPass, RegionPaintPlan, RootPaintScope};
use crate::blood::CallbackHost;
use crate::render::effects::executor::{Admission, EffectExecutor};
use crate::render::effects::gaussian::Page;
use crate::render::paint::filtered::{self, Preparation, PreparedSource, UnitScope};
use crate::scratch::Recycled;

#[derive(Default)]
#[repr(u8)]
pub(super) enum UnitResult {
    #[default]
    Abort,
    Culled,
    Drawn,
    Stop,
}

unsafe extern "C" {
    fn crystal_paint_regular_units(
        host: u64,
        start: u64,
        end: u64,
        limited: bool,
        initial_cost: u32,
        maximum: u32,
    ) -> u64;
    fn crystal_paint_filtered_units(
        host: u64,
        start: u64,
        end: u64,
        initial_cost: u32,
        maximum: u32,
    ) -> u64;
}

struct Units<'a> {
    stop: &'a mut dyn FnMut() -> bool,
    visit: &'a mut dyn FnMut(usize) -> UnitResult,
}

pub(super) fn regular_units(
    range: Range<usize>,
    budget: Option<(u32, u32)>,
    mut stop: impl FnMut() -> bool,
    mut visit: impl FnMut(usize) -> UnitResult,
) -> usize {
    let mut host = CallbackHost::new(Units {
        stop: &mut stop,
        visit: &mut visit,
    });
    let (initial_cost, maximum) = budget.unwrap_or_default();
    // SAFETY: the live host is borrowed by callbacks just during this call.
    let next = crate::blood::checked(|| unsafe {
        crystal_paint_regular_units(
            std::ptr::from_mut(&mut host) as u64,
            range.start as u64,
            range.end as u64,
            budget.is_some(),
            initial_cost,
            maximum,
        )
    });
    host.finish();
    next as usize
}

fn invoke_regular<T: Default>(handle: u64, callback: impl FnOnce(&mut Units<'_>) -> T) -> T {
    // SAFETY: the export only borrows its live host through these callbacks.
    let host = unsafe { &mut *(handle as *mut CallbackHost<Units<'_>>) };
    host.invoke(callback)
}

#[unsafe(no_mangle)]
extern "C" fn crystal_paint_units_stop(handle: u64) -> bool {
    invoke_regular(handle, |host| (host.stop)())
}

#[unsafe(no_mangle)]
extern "C" fn crystal_paint_units_visit(handle: u64, index: u64) -> u8 {
    invoke_regular(handle, |host| (host.visit)(index as usize)) as u8
}

#[unsafe(no_mangle)]
extern "C" fn crystal_paint_units_cost(handle: u64) -> u32 {
    invoke_regular(handle, |_| crate::render::paint::save_layer_count())
}

#[derive(Default)]
#[repr(u8)]
enum FilterUnit {
    #[default]
    Abort,
    Culled,
    Ordinary,
    Captured,
    Deferred,
}

struct FilterUnits<'call, 'scene> {
    canvas: &'call Canvas,
    pass: &'call PaintPass<'scene>,
    plan: Option<&'call RegionPaintPlan>,
    ctx: &'call mut DirectContext,
    executor: &'call mut dyn EffectExecutor,
    identity: Matrix,
    active: ActivePath,
    ancestors: Recycled<Vec<u32>>,
    ordinary: Option<(UnitScope, u32, RootPaintScope)>,
    sources: Vec<PreparedSource>,
    page: Option<Page>,
    started: Instant,
}

impl FilterUnits<'_, '_> {
    fn prepare(&mut self, index: usize, keep_ordinary: bool) -> FilterUnit {
        let (id, root_scope, native_filters) =
            region_unit_at(self.plan, self.pass.pool, index, &mut self.ancestors);
        if self.pass.pool.get(id).is_some_and(|shape| {
            super::is_subpixel_leaf(
                shape,
                self.pass.pool,
                self.pass.factor,
                self.pass.modifiers,
                self.pass.text_layout,
            )
        }) {
            return FilterUnit::Culled;
        }
        let Some(scope) = UnitScope::new(self.pass, &self.ancestors, &self.identity) else {
            return FilterUnit::Culled;
        };
        let preparation = if native_filters && self.pass.guide_backdrop.is_none() {
            filtered::prepare(
                self.canvas,
                self.pass,
                scope,
                id,
                self.ctx,
                self.executor,
                self.sources.first().map(|source| &source.plan),
            )
        } else {
            Ok(Preparation::Ordinary(scope))
        };
        match preparation {
            Ok(Preparation::Filtered(source)) => {
                self.sources.push(source);
                FilterUnit::Captured
            }
            Ok(Preparation::Ordinary(scope)) => {
                if keep_ordinary {
                    self.ordinary = Some((scope, id, root_scope));
                }
                FilterUnit::Ordinary
            }
            Ok(Preparation::Pending | Preparation::Different) => FilterUnit::Deferred,
            Err(_) => FilterUnit::Culled,
        }
    }
}

pub(super) fn filtered_units(
    canvas: &Canvas,
    pass: &PaintPass<'_>,
    plan: Option<&RegionPaintPlan>,
    range: Range<usize>,
    max_layers: u32,
    ctx: &mut DirectContext,
    executor: &mut dyn EffectExecutor,
) -> usize {
    let identity = Matrix::new_identity();
    let ancestors = crate::scratch::ID_VECS.acquire();
    let active = ActivePath::default();
    let initial_cost = crate::render::paint::save_layer_count();
    let mut host = CallbackHost::new(FilterUnits {
        canvas,
        pass,
        plan,
        ctx,
        executor,
        identity,
        active,
        ancestors,
        ordinary: None,
        sources: Vec::new(),
        page: None,
        started: crate::metrics::now(),
    });
    // SAFETY: the live host is borrowed by callbacks just during this call.
    let next = crate::blood::checked(|| unsafe {
        crystal_paint_filtered_units(
            std::ptr::from_mut(&mut host) as u64,
            range.start as u64,
            range.end as u64,
            initial_cost,
            max_layers,
        )
    });
    host.finish();
    next as usize
}

fn invoke_filter<T: Default>(
    handle: u64,
    callback: impl FnOnce(&mut FilterUnits<'_, '_>) -> T,
) -> T {
    // SAFETY: the export only borrows its live host through these callbacks.
    let host = unsafe { &mut *(handle as *mut CallbackHost<FilterUnits<'_, '_>>) };
    host.invoke(callback)
}

#[unsafe(no_mangle)]
extern "C" fn crystal_paint_filter_units_expired(handle: u64) -> bool {
    invoke_filter(handle, |host| {
        host.started.elapsed() >= Duration::from_millis(2)
    })
}

#[unsafe(no_mangle)]
extern "C" fn crystal_paint_filter_units_prepare(
    handle: u64,
    index: u64,
    keep_ordinary: bool,
) -> u8 {
    invoke_filter(handle, |host| host.prepare(index as usize, keep_ordinary)) as u8
}

#[unsafe(no_mangle)]
extern "C" fn crystal_paint_filter_units_ordinary(handle: u64) -> bool {
    invoke_filter(handle, |host| {
        let (scope, id, root_scope) = host.ordinary.take().expect("prepared ordinary paint unit");
        let _ = scope.paint(host.canvas, host.pass, id, &mut host.active, root_scope);
        true
    })
}

#[unsafe(no_mangle)]
extern "C" fn crystal_paint_filter_units_admit(handle: u64, source: u64, remaining: u64) -> u64 {
    invoke_filter(handle, |host| {
        let plan = &host.sources[source as usize].plan;
        host.page = match host.executor.admit(host.ctx, plan, remaining as usize) {
            Admission::Ready(page) => Some(page),
            Admission::Pending | Admission::Unsupported => None,
        };
        host.page.map_or(0, |page| page.count as u64)
    })
}

#[unsafe(no_mangle)]
extern "C" fn crystal_paint_filter_units_execute(handle: u64, first: u64, count: u64) -> bool {
    invoke_filter(handle, |host| {
        let page = host.page.take().expect("admitted paint page");
        let start = first as usize;
        filtered::execute(
            host.canvas,
            host.ctx,
            host.executor,
            page,
            &host.sources[start..start + count as usize],
        )
    })
}

#[unsafe(no_mangle)]
extern "C" fn crystal_paint_filter_units_cost(handle: u64) -> u32 {
    invoke_filter(handle, |_| crate::render::paint::save_layer_count())
}

#[unsafe(no_mangle)]
extern "C" fn crystal_paint_filter_units_close_batch(handle: u64) -> bool {
    invoke_filter(handle, |host| {
        host.sources = Vec::new();
        true
    })
}
