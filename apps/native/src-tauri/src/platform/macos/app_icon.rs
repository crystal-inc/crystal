use objc2::{AnyThread, MainThreadMarker};
use objc2_app_kit::{NSApplication, NSImage};
use objc2_foundation::NSData;
use tauri::{RunEvent, Theme, WindowEvent};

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

/// Applies the icon selected for the current macOS system appearance.
///
/// Tauri dispatches run-loop and window events on AppKit's main thread.
/// Returning an error keeps a malformed icon from preventing the application
/// from starting; the caller logs it and leaves the current bundle icon in
/// place.
pub fn apply(theme: Theme) -> Result<(), &'static str> {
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
    match event {
        WindowEvent::ThemeChanged(theme) => Some(*theme),
        _ => None,
    }
}

pub fn initial_update(event: &RunEvent) -> bool {
    matches!(event, RunEvent::Ready)
}

#[cfg(test)]
mod tests {
    use super::*;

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

    #[test]
    fn ready_run_event_requests_the_initial_icon_update() {
        assert!(initial_update(&RunEvent::Ready));
        assert!(!initial_update(&RunEvent::Exit));
    }
}
