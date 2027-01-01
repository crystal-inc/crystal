//! What the shell can say about a page that ended: fixed codes, ages and sizes,
//! nothing the page held. `webContentLoss.ts` in the product lists the same codes
//! and drops any other before a report leaves the device.
use serde::{Deserialize, Serialize};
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

/// What the page tells of itself while it lives (`nativeDiagnosticsHost.ts`).
#[derive(Clone, Copy, Debug, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct PageState {
    /// Told onwards as the time out of sight.
    #[serde(skip_serializing)]
    pub(super) in_sight: bool,
    pub(super) file_open: bool,
    pub(super) file_layers: Option<u64>,
    pub(super) files_opened: u64,
    pub(super) closed_files_in_memory: u64,
    pub(super) agent_working: bool,
    pub(super) text_core_mb: u64,
    pub(super) checkpoint_running: bool,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct ToldState {
    /// How long before the end the page told it.
    pub(super) age_ms: u64,
    #[serde(flatten)]
    pub(super) state: PageState,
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
    /// Over 16 GB of memory, where WebKit lets a page grow larger.
    pub(super) large_memory: Option<bool>,
    pub(super) out_of_sight_ms: Option<u64>,
    /// `None` when the page never told it.
    pub(super) page_state: Option<ToldState>,
}

#[derive(Default)]
struct Page {
    started: Option<Instant>,
    process: Option<i32>,
    memory_mb: Option<u64>,
    told: Option<(PageState, Instant)>,
    out_of_sight_since: Option<Instant>,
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
            // A reloaded page has opened nothing yet, but is no more in sight.
            page.told = None;
        }
    }

    /// The page's clock stops with the page, so the time out of sight is kept here.
    pub(super) fn page_told(&self, state: PageState) {
        if let Ok(mut page) = self.page.lock() {
            let now = Instant::now();
            page.told = Some((state, now));
            page.out_of_sight_since = if state.in_sight {
                None
            } else {
                page.out_of_sight_since.or(Some(now))
            };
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
            #[cfg(target_os = "macos")]
            large_memory: macos::large_memory(),
            #[cfg(not(target_os = "macos"))]
            large_memory: None,
            out_of_sight_ms: page
                .out_of_sight_since
                .map(|since| millis(since.elapsed()))
                .or(page.told.map(|_| 0)),
            page_state: page.told.map(|(state, at)| ToldState {
                age_ms: millis(at.elapsed()),
                state,
            }),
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

    /// # Safety
    /// `T` is the plain integer the system stores under `name`.
    unsafe fn system_value<T: Default>(name: &std::ffi::CStr) -> Option<T> {
        let mut value = T::default();
        let mut size = std::mem::size_of::<T>();
        let failed = libc::sysctlbyname(
            name.as_ptr(),
            (&raw mut value).cast(),
            &mut size,
            std::ptr::null_mut(),
            0,
        ) != 0;
        (!failed).then_some(value)
    }

    /// WebKit's own line between its two limits for a page.
    pub(super) fn large_memory() -> Option<bool> {
        // SAFETY: the memory size is a 64-bit integer.
        let bytes: u64 = unsafe { system_value(c"hw.memsize") }?;
        Some(bytes > 16 << 30)
    }

    pub(super) fn memory_pressure() -> Option<MemoryPressure> {
        // SAFETY: the pressure level is a C integer.
        let level: libc::c_int = unsafe { system_value(c"kern.memorystatus_vm_pressure_level") }?;
        match level {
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

    fn told(in_sight: bool) -> PageState {
        PageState {
            in_sight,
            file_open: true,
            file_layers: Some(10),
            files_opened: 1,
            closed_files_in_memory: 0,
            agent_working: false,
            text_core_mb: 1,
            checkpoint_running: false,
        }
    }

    #[test]
    fn a_page_that_never_told_its_state_has_none() {
        let watch = Watch::default();
        watch.page_started();
        let evidence = watch.ended(Reason::MemoryLimit, None);
        assert_eq!(evidence.page_state, None);
        assert_eq!(evidence.out_of_sight_ms, None);
        assert!(evidence.large_memory.is_some());
    }

    #[test]
    fn the_last_state_the_page_told_outlives_it_once() {
        let watch = Watch::default();
        watch.page_told(PageState {
            file_layers: None,
            ..told(true)
        });
        watch.page_told(told(true));
        let evidence = watch.ended(Reason::MemoryLimit, None);
        assert_eq!(evidence.page_state.unwrap().state, told(true));
        assert_eq!(evidence.out_of_sight_ms, Some(0));
        assert_eq!(watch.ended(Reason::Crash, None).page_state, None);
    }

    #[test]
    fn time_out_of_sight_runs_from_the_first_word_of_it() {
        let watch = Watch::default();
        let pause = Duration::from_millis(20);
        watch.page_told(told(false));
        std::thread::sleep(pause);
        watch.page_told(told(false));
        // Reloaded where nobody sees it.
        watch.page_started();
        std::thread::sleep(pause);
        let evidence = watch.ended(Reason::MemoryLimit, None);
        assert!(evidence.out_of_sight_ms.unwrap() >= 40);
        assert_eq!(evidence.page_state, None);
        watch.page_told(told(false));
        std::thread::sleep(pause);
        watch.page_told(told(true));
        let returned = watch.ended(Reason::MemoryLimit, None);
        assert_eq!(returned.out_of_sight_ms, Some(0));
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
