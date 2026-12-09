//! Tells every canvas when macOS is short of memory.
//!
//! The main canvas sizes its GPU budget to the device (`VramBudget::for_device`),
//! and on Apple silicon the GPU shares memory with every other app. While the
//! system reports memory pressure (warning or critical), each canvas holds
//! itself to the fixed desktop budget and sheds the rest; when the system
//! reports normal again, the device budget applies again.

use std::sync::OnceLock;

use dispatch2::{
    dispatch_source_memorypressure_flags_t as Flags, DispatchObject, DispatchQoS, DispatchQueue,
    DispatchRetained, DispatchSource, GlobalQueueIdentifier,
};
use tauri::{AppHandle, Manager};

use crate::AppState;

/// The process's memory-pressure source; kept for the life of the app.
static SOURCE: OnceLock<DispatchRetained<DispatchSource>> = OnceLock::new();

/// Start watching memory pressure for `app`'s canvases. Later calls do nothing.
pub(crate) fn watch(app: AppHandle) {
    if SOURCE.get().is_some() {
        return;
    }
    let queue = DispatchQueue::global_queue(GlobalQueueIdentifier::QualityOfService(
        DispatchQoS::Utility,
    ));
    let mask = (Flags::DISPATCH_MEMORYPRESSURE_NORMAL.0
        | Flags::DISPATCH_MEMORYPRESSURE_WARN.0
        | Flags::DISPATCH_MEMORYPRESSURE_CRITICAL.0) as usize;
    // SAFETY: the memory-pressure source type takes no handle and this mask.
    let source = unsafe {
        DispatchSource::new(
            &raw const dispatch2::_dispatch_source_type_memorypressure as *mut _,
            0,
            mask,
            Some(&queue),
        )
    };
    let handler = block2::RcBlock::new(move || {
        let Some(source) = SOURCE.get() else {
            return;
        };
        let under_pressure = under_pressure(source.data());
        notify(&app, under_pressure);
    });
    // SAFETY: dispatch copies the block; it lives as long as the source.
    unsafe { source.set_event_handler_with_block(&*handler as *const _ as *mut _) };
    if SOURCE.set(source).is_ok() {
        if let Some(source) = SOURCE.get() {
            source.activate();
        }
    }
}

/// Whether a memory-pressure event's flags report the system short of memory.
fn under_pressure(flags: usize) -> bool {
    flags
        & (Flags::DISPATCH_MEMORYPRESSURE_WARN.0 | Flags::DISPATCH_MEMORYPRESSURE_CRITICAL.0)
            as usize
        != 0
}

fn notify(app: &AppHandle, under_pressure: bool) {
    let Some(state) = app.try_state::<AppState>() else {
        return;
    };
    let mut hosts = Vec::new();
    if let Some(host) = state
        .host
        .lock()
        .unwrap_or_else(|error| error.into_inner())
        .clone()
    {
        hosts.push(host);
    }
    hosts.extend(
        state
            .canvas_outputs
            .lock()
            .unwrap_or_else(|error| error.into_inner())
            .values()
            .map(|output| output.host.clone()),
    );
    for host in hosts {
        // A host that already shut down has nothing to shed.
        let _ = host.set_memory_pressure(under_pressure);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn warning_and_critical_are_pressure_and_normal_is_not() {
        assert!(!under_pressure(
            Flags::DISPATCH_MEMORYPRESSURE_NORMAL.0 as usize
        ));
        assert!(under_pressure(
            Flags::DISPATCH_MEMORYPRESSURE_WARN.0 as usize
        ));
        assert!(under_pressure(
            Flags::DISPATCH_MEMORYPRESSURE_CRITICAL.0 as usize
        ));
    }
}
