//! AppKit owns the screen loupe; the application receives only the chosen color.
use block2::RcBlock;
use objc2::MainThreadMarker;
use objc2_app_kit::{NSColor, NSColorSampler, NSColorSpace};
use std::cell::RefCell;
use std::sync::atomic::{AtomicBool, Ordering};

// NSColorSampler attaches new callers to an existing OS session. Keep admission
// exclusive until its callback, including when a webview has abandoned a result.
static SAMPLING: AtomicBool = AtomicBool::new(false);

struct SamplingSession<'a>(&'a AtomicBool);

impl<'a> SamplingSession<'a> {
    fn begin(active: &'a AtomicBool) -> Option<Self> {
        active
            .compare_exchange(false, true, Ordering::AcqRel, Ordering::Acquire)
            .ok()
            .map(|_| Self(active))
    }
}

impl Drop for SamplingSession<'_> {
    fn drop(&mut self) {
        self.0.store(false, Ordering::Release);
    }
}

#[derive(Debug, serde::Serialize)]
pub struct SampledRgba {
    r: f64,
    g: f64,
    b: f64,
    a: f64,
}

fn srgb_components(color: Option<&NSColor>) -> Option<SampledRgba> {
    let color = color?.colorUsingColorSpace(&NSColorSpace::sRGBColorSpace())?;
    Some(SampledRgba {
        r: color.redComponent().clamp(0.0, 1.0),
        g: color.greenComponent().clamp(0.0, 1.0),
        b: color.blueComponent().clamp(0.0, 1.0),
        a: color.alphaComponent().clamp(0.0, 1.0),
    })
}

/// The native system sampler requires no app-owned screen capture. Escape is
/// reported as a nil color. AppKit exposes no public programmatic dismissal;
/// an aborted editor request ignores the result while this OS session finishes.
#[tauri::command]
pub async fn sample_screen_color(window: tauri::Window) -> Result<Option<SampledRgba>, String> {
    let Some(session) = SamplingSession::begin(&SAMPLING) else {
        return Ok(None);
    };
    let (sender, result) = tokio::sync::oneshot::channel();
    window
        .run_on_main_thread(move || {
            if MainThreadMarker::new().is_none() {
                return;
            }
            let pending = RefCell::new(Some((session, sender)));
            let completion = RcBlock::new(move |color: *mut NSColor| {
                let Some((session, sender)) = pending.borrow_mut().take() else {
                    return;
                };
                // SAFETY: AppKit passes nil on cancellation or a live NSColor
                // for the duration of this main-thread completion callback.
                let sample = srgb_components(unsafe { color.as_ref() });
                drop(session);
                let _ = sender.send(sample);
            });
            // SAFETY: this closure executes on AppKit's main thread. The OS
            // retains the sampler and completion block until the session ends.
            unsafe { NSColorSampler::new().showSamplerWithSelectionHandler(&completion) };
        })
        .map_err(|error| error.to_string())?;
    result
        .await
        .map_err(|_| "System color sampling ended without a result".to_owned())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn returns_srgb_components_and_preserves_alpha() {
        let color = NSColor::colorWithSRGBRed_green_blue_alpha(0.2, 0.4, 0.6, 0.3);
        let sample = srgb_components(Some(&color)).expect("convert sRGB color");
        for (actual, expected) in [
            (sample.r, 0.2),
            (sample.g, 0.4),
            (sample.b, 0.6),
            (sample.a, 0.3),
        ] {
            assert!((actual - expected).abs() < 0.00001);
        }
    }

    #[test]
    fn converts_display_p3_to_bounded_srgb_instead_of_returning_p3_components() {
        let color = NSColor::colorWithDisplayP3Red_green_blue_alpha(0.7, 0.4, 0.3, 1.0);
        let sample = srgb_components(Some(&color)).expect("convert Display P3 color");
        for component in [sample.r, sample.g, sample.b, sample.a] {
            assert!(component.is_finite());
            assert!((0.0..=1.0).contains(&component));
        }
        assert!(sample.r > 0.73);
        assert!(sample.g < 0.4);
        assert!(sample.b < 0.3);
    }

    #[test]
    fn user_cancellation_produces_no_color() {
        assert!(srgb_components(None).is_none());
    }

    #[test]
    fn keeps_system_sampling_exclusive_until_its_callback_finishes() {
        let active = AtomicBool::new(false);
        let session = SamplingSession::begin(&active).expect("first sampling session");
        assert!(SamplingSession::begin(&active).is_none());
        drop(session);
        assert!(SamplingSession::begin(&active).is_some());
    }
}
