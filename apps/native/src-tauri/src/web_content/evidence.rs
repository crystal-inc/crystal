//! What the shell can say about a page that ended: fixed codes, ages and sizes,
//! nothing the page held. `webContentLoss.ts` in the product lists the same codes
//! and drops any other before a report leaves the device.
use serde::Serialize;
use std::{
    sync::Mutex,
    time::{Duration, Instant},
};

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "kebab-case")]
#[allow(dead_code)] // Each platform reports only some of them.
pub(super) enum Reason {
    /// Also a process the system ended: WebKit doesn't tell the two apart.
    Crash,
    MemoryLimit,
    CpuLimit,
    Unresponsive,
    Killed,
    LaunchFailed,
    Unknown,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "kebab-case")]
pub(super) enum WindowState {
    Focused,
    Unfocused,
    Minimized,
    Hidden,
}

/// How short of memory the whole computer was.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "kebab-case")]
#[allow(dead_code)] // Read on macOS only.
pub(super) enum MemoryPressure {
    Normal,
    Warning,
    Critical,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct Evidence {
    pub(super) reason: Reason,
    pub(super) platform: &'static str,
    pub(super) window_state: Option<WindowState>,
    pub(super) app_age_ms: u64,
    pub(super) page_age_ms: Option<u64>,
    /// The page process's last measured size; a dead process has none.
    pub(super) page_memory_mb: Option<u64>,
    pub(super) memory_pressure: Option<MemoryPressure>,
}

#[derive(Default)]
struct Page {
    started: Option<Instant>,
    process: Option<i32>,
    memory_mb: Option<u64>,
}

/// The living page, observed so that something is known once it is gone.
pub(super) struct Watch {
    app_started: Instant,
    page: Mutex<Page>,
}

impl Default for Watch {
    fn default() -> Self {
        Self {
            app_started: Instant::now(),
            page: Mutex::default(),
        }
    }
}

impl Watch {
    pub(super) fn page_started(&self) {
        if let Ok(mut page) = self.page.lock() {
            page.started = Some(Instant::now());
        }
    }

    #[cfg(target_os = "macos")]
    pub(super) fn page_runs_in(&self, process: Option<i32>) {
        if let Ok(mut page) = self.page.lock() {
            page.process = process;
            page.memory_mb = None;
        }
    }

    #[cfg(target_os = "macos")]
    pub(super) fn measure(&self) {
        if let Ok(mut page) = self.page.lock() {
            if let Some(size) = page.process.and_then(macos::process_memory_mb) {
                page.memory_mb = Some(size);
            }
        }
    }

    /// Takes what was known of the page; the next one starts from nothing.
    pub(super) fn ended(&self, reason: Reason, window_state: Option<WindowState>) -> Evidence {
        let page = self
            .page
            .lock()
            .map(|mut page| std::mem::take(&mut *page))
            .unwrap_or_default();
        Evidence {
            reason,
            platform: std::env::consts::OS,
            window_state,
            app_age_ms: millis(self.app_started.elapsed()),
            page_age_ms: page.started.map(|started| millis(started.elapsed())),
            page_memory_mb: page.memory_mb,
            #[cfg(target_os = "macos")]
            memory_pressure: macos::memory_pressure(),
            #[cfg(not(target_os = "macos"))]
            memory_pressure: None,
        }
    }
}

fn millis(duration: Duration) -> u64 {
    duration.as_millis() as u64
}

pub(super) fn window_state(page: &tauri::Webview) -> Option<WindowState> {
    let window = page.window();
    Some(if window.is_minimized().ok()? {
        WindowState::Minimized
    } else if !window.is_visible().ok()? {
        WindowState::Hidden
    } else if window.is_focused().ok()? {
        WindowState::Focused
    } else {
        WindowState::Unfocused
    })
}

#[cfg(target_os = "macos")]
pub(super) mod macos {
    use super::{MemoryPressure, Reason};
    use crate::web_content::Recovery;
    use objc2::{msg_send, runtime::NSObjectProtocol, sel};
    use objc2_web_kit::WKWebView;
    use std::time::Duration;
    use tauri::Manager;

    /// Often enough to catch a page that grows while it opens a document, and
    /// each time only one system call of a few microseconds.
    const MEASURE_EVERY: Duration = Duration::from_secs(10);

    /// WebKit's `_WKProcessTerminationReason`.
    pub(in crate::web_content) fn reason(code: Option<isize>) -> Reason {
        match code {
            Some(0) => Reason::MemoryLimit,
            Some(1) => Reason::CpuLimit,
            Some(3) => Reason::Crash,
            _ => Reason::Unknown,
        }
    }

    pub(in crate::web_content) fn find_process(webview: &tauri::Webview) {
        let app = webview.app_handle().clone();
        let _ = webview.with_webview(move |platform| {
            // SAFETY: Tauri supplies its live WKWebView here on the main thread.
            let view = unsafe { &*platform.inner().cast::<WKWebView>() };
            let process = view
                .respondsToSelector(sel!(_webProcessIdentifier))
                // SAFETY: probed above; answers a pid, 0 without a process.
                .then(|| unsafe { msg_send![view, _webProcessIdentifier] })
                .filter(|process: &i32| *process > 0);
            if let Some(recovery) = app.try_state::<Recovery>() {
                recovery.watch.page_runs_in(process);
            }
        });
    }

    pub(in crate::web_content) fn keep_measuring(app: tauri::AppHandle) {
        tauri::async_runtime::spawn(async move {
            loop {
                tokio::time::sleep(MEASURE_EVERY).await;
                if let Some(recovery) = app.try_state::<Recovery>() {
                    recovery.watch.measure();
                }
            }
        });
    }

    /// The size the system itself judges a process by.
    pub(super) fn process_memory_mb(process: i32) -> Option<u64> {
        let mut usage = std::mem::MaybeUninit::<libc::rusage_info_v4>::zeroed();
        // SAFETY: the buffer is the struct this flavor fills in.
        let usage = unsafe {
            if libc::proc_pid_rusage(process, libc::RUSAGE_INFO_V4, usage.as_mut_ptr().cast()) != 0
            {
                return None;
            }
            usage.assume_init()
        };
        Some(usage.ri_phys_footprint >> 20)
    }

    pub(super) fn memory_pressure() -> Option<MemoryPressure> {
        let mut level: libc::c_int = 0;
        let mut size = std::mem::size_of_val(&level);
        // SAFETY: a NUL-terminated name and an integer of the size passed with it.
        let failed = unsafe {
            libc::sysctlbyname(
                c"kern.memorystatus_vm_pressure_level".as_ptr(),
                (&raw mut level).cast(),
                &mut size,
                std::ptr::null_mut(),
                0,
            )
        } != 0;
        match level {
            _ if failed => None,
            1 => Some(MemoryPressure::Normal),
            2 => Some(MemoryPressure::Warning),
            4 => Some(MemoryPressure::Critical),
            _ => None,
        }
    }
}

#[cfg(all(test, target_os = "macos"))]
mod tests {
    use super::*;

    #[test]
    fn a_page_is_described_once_and_the_next_starts_from_nothing() {
        let watch = Watch::default();
        watch.page_started();
        // This process stands in for the page's.
        watch.page_runs_in(Some(std::process::id() as i32));
        watch.measure();
        let first = watch.ended(Reason::Crash, Some(WindowState::Hidden));
        assert!(first.page_age_ms.is_some());
        assert!(first.page_memory_mb.is_some_and(|size| size > 0));
        assert!(first.memory_pressure.is_some());
        let second = watch.ended(Reason::Crash, None);
        assert_eq!(second.page_age_ms, None);
        assert_eq!(second.page_memory_mb, None);
    }

    #[test]
    fn a_process_that_is_gone_keeps_its_last_size() {
        let mut child = std::process::Command::new("/bin/sleep")
            .arg("30")
            .spawn()
            .unwrap();
        let watch = Watch::default();
        watch.page_runs_in(Some(child.id() as i32));
        watch.measure();
        let _ = child.kill();
        let _ = child.wait();
        watch.measure();
        let evidence = watch.ended(Reason::Crash, None);
        assert!(evidence.page_memory_mb.is_some());
    }

    #[test]
    fn webkit_reasons_have_a_name() {
        assert_eq!(macos::reason(Some(0)), Reason::MemoryLimit);
        assert_eq!(macos::reason(Some(1)), Reason::CpuLimit);
        assert_eq!(macos::reason(Some(3)), Reason::Crash);
        assert_eq!(macos::reason(Some(99)), Reason::Unknown);
        assert_eq!(macos::reason(None), Reason::Unknown);
    }
}
