use objc2::{AnyThread, MainThreadMarker};
use objc2_app_kit::{NSApplication, NSImage};
use objc2_foundation::{NSData, NSProcessInfo};
use tauri::{RunEvent, Theme, WindowEvent};

const LAYERED_ICON_MINIMUM_MAJOR_VERSION: isize = 26;
const LIGHT_APPEARANCE_ICON: &[u8] = include_bytes!("../../../icons/icon-light.icns");
const DARK_APPEARANCE_ICON: &[u8] = include_bytes!("../../../icons/icon-dark.icns");

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum IconVariant {
    LightAppearance,
    DarkAppearance,
}

fn variant_for_theme(theme: Theme) -> IconVariant {
    match theme {
        Theme::Light => IconVariant::LightAppearance,
        Theme::Dark => IconVariant::DarkAppearance,
        _ => IconVariant::LightAppearance,
    }
}

fn icon_bytes_for_theme(theme: Theme) -> &'static [u8] {
    match variant_for_theme(theme) {
        IconVariant::LightAppearance => LIGHT_APPEARANCE_ICON,
        IconVariant::DarkAppearance => DARK_APPEARANCE_ICON,
    }
}

const fn should_use_runtime_override(debug_build: bool, macos_major_version: isize) -> bool {
    debug_build || macos_major_version < LAYERED_ICON_MINIMUM_MAJOR_VERSION
}

fn runtime_override_enabled() -> bool {
    let macos_major_version = NSProcessInfo::processInfo()
        .operatingSystemVersion()
        .majorVersion;
    should_use_runtime_override(cfg!(debug_assertions), macos_major_version)
}

/// Applies the flattened fallback selected for the current system appearance.
///
/// macOS 26+ release bundles use the layered Icon Composer asset and leave the
/// original application icon untouched. Development and older systems use the
/// generated ICNS fallbacks. Tauri dispatches run-loop and window events on
/// AppKit's main thread. Returning an error keeps a malformed fallback from
/// preventing the application from starting.
pub fn apply(theme: Theme) -> Result<(), &'static str> {
    if !runtime_override_enabled() {
        return Ok(());
    }

    let mtm = MainThreadMarker::new().ok_or("application icon update ran off the main thread")?;
    let bytes = icon_bytes_for_theme(theme);
    // SAFETY: `dataWithBytes_length` copies `bytes` into an owned NSData. The
    // static slice is valid for the entire call and its length is exact.
    let data = unsafe { NSData::dataWithBytes_length(bytes.as_ptr().cast(), bytes.len()) };
    let image = NSImage::initWithData(NSImage::alloc(), &data)
        .ok_or("embedded application icon is not a valid image")?;
    let application = NSApplication::sharedApplication(mtm);
    // SAFETY: `image` is non-null and AppKit retains the application icon.
    unsafe { application.setApplicationIconImage(Some(&image)) };
    Ok(())
}

pub fn theme_change(event: &WindowEvent) -> Option<Theme> {
    if !runtime_override_enabled() {
        return None;
    }

    match event {
        WindowEvent::ThemeChanged(theme) => Some(*theme),
        _ => None,
    }
}

pub fn initial_update(event: &RunEvent) -> bool {
    runtime_override_enabled() && matches!(event, RunEvent::Ready)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn runtime_fallback_covers_development_and_pre_tahoe_releases() {
        assert!(should_use_runtime_override(true, 26));
        assert!(should_use_runtime_override(false, 25));
        assert!(!should_use_runtime_override(false, 26));
        assert!(!should_use_runtime_override(false, 27));
    }

    #[test]
    fn system_appearance_selects_the_deliberately_contrasting_icon() {
        assert_eq!(
            variant_for_theme(Theme::Light),
            IconVariant::LightAppearance
        );
        assert_eq!(variant_for_theme(Theme::Dark), IconVariant::DarkAppearance);
    }

    #[test]
    fn each_system_appearance_embeds_its_own_valid_icns_container() {
        let light = icon_bytes_for_theme(Theme::Light);
        let dark = icon_bytes_for_theme(Theme::Dark);

        assert!(light.starts_with(b"icns"));
        assert!(dark.starts_with(b"icns"));
        assert_ne!(light, dark);
        assert_eq!(light, include_bytes!("../../../icons/icon-light.icns"));
        assert_eq!(dark, include_bytes!("../../../icons/icon-dark.icns"));
    }

    #[cfg(debug_assertions)]
    #[test]
    fn only_theme_changed_window_events_request_an_icon_update() {
        assert_eq!(
            theme_change(&WindowEvent::ThemeChanged(Theme::Light)),
            Some(Theme::Light)
        );
        assert_eq!(
            theme_change(&WindowEvent::ThemeChanged(Theme::Dark)),
            Some(Theme::Dark)
        );
        assert_eq!(theme_change(&WindowEvent::Focused(false)), None);
    }

    #[cfg(debug_assertions)]
    #[test]
    fn ready_run_event_requests_the_initial_icon_update() {
        assert!(initial_update(&RunEvent::Ready));
        assert!(!initial_update(&RunEvent::Exit));
    }

    #[cfg(not(debug_assertions))]
    #[test]
    fn release_uses_the_runtime_policy_for_the_current_macos_version() {
        if runtime_override_enabled() {
            assert_eq!(
                theme_change(&WindowEvent::ThemeChanged(Theme::Dark)),
                Some(Theme::Dark)
            );
            assert!(initial_update(&RunEvent::Ready));
        } else {
            assert_eq!(theme_change(&WindowEvent::ThemeChanged(Theme::Dark)), None);
            assert!(!initial_update(&RunEvent::Ready));
            assert_eq!(apply(Theme::Dark), Ok(()));
        }
    }
}
