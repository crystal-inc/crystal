use super::model::*;

fn screen(name: &str, x: f64, y: f64, width: f64, height: f64) -> Screen {
    Screen {
        display: Display {
            name: Some(name.into()),
            origin: [x, y],
        },
        work_area: Rect {
            x,
            y,
            width,
            height,
        },
    }
}

#[test]
fn fresh_window_fills_the_visible_work_area_in_logical_points() {
    let screens = [screen("built-in", 0.0, 25.0, 1512.0, 870.0)];
    let (_, frame) = placement(None, &screens, 0).unwrap();
    assert_eq!(
        frame,
        Rect {
            x: 0.0,
            y: 25.0,
            width: 1512.0,
            height: 870.0
        }
    );
}

#[test]
fn fresh_window_is_capped_and_centered_on_a_large_screen() {
    let screens = [screen("large", -3200.0, 0.0, 3200.0, 1800.0)];
    assert_eq!(
        placement(None, &screens, 0).unwrap().1,
        Rect {
            x: -2700.0,
            y: 200.0,
            width: 2200.0,
            height: 1400.0
        }
    );
}

#[test]
fn saved_geometry_roundtrips_without_the_fresh_window_cap() {
    let screens = [screen("large", -3200.0, 40.0, 3200.0, 1800.0)];
    let frame = Rect {
        x: -3000.0,
        y: 140.0,
        width: 2600.0,
        height: 1600.0,
    };
    let saved = SavedWindow::capture(&screens[0], frame);
    assert_eq!(placement(Some(&saved), &screens, 0).unwrap().1, frame);
}

#[test]
fn disconnected_display_falls_back_and_fits_both_axes() {
    let old = screen("external", -3200.0, 40.0, 3200.0, 1800.0);
    let saved = SavedWindow::capture(
        &old,
        Rect {
            x: -3000.0,
            y: 140.0,
            width: 2600.0,
            height: 1600.0,
        },
    );
    let screens = [screen("built-in", 0.0, 25.0, 1280.0, 700.0)];
    assert_eq!(
        placement(Some(&saved), &screens, 0).unwrap().1,
        Rect {
            x: 0.0,
            y: 25.0,
            width: 1280.0,
            height: 700.0
        }
    );
}

#[test]
fn display_identity_survives_layout_changes_and_clamps_position() {
    let old = screen("external", -3200.0, 40.0, 3200.0, 1800.0);
    let saved = SavedWindow::capture(
        &old,
        Rect {
            x: -1400.0,
            y: 940.0,
            width: 1000.0,
            height: 800.0,
        },
    );
    let screens = [
        screen("built-in", 0.0, 25.0, 1512.0, 870.0),
        screen("external", 1512.0, -200.0, 1920.0, 1080.0),
    ];
    assert_eq!(
        placement(Some(&saved), &screens, 0).unwrap(),
        (
            1,
            Rect {
                x: 2432.0,
                y: 80.0,
                width: 1000.0,
                height: 800.0
            }
        )
    );
}

#[test]
fn identical_monitor_names_do_not_override_the_current_monitor() {
    let old = screen("display", 5000.0, 0.0, 1920.0, 1080.0);
    let saved = SavedWindow::capture(&old, old.work_area);
    let screens = [
        screen("display", -1920.0, 0.0, 1920.0, 1080.0),
        screen("display", 0.0, 0.0, 1920.0, 1080.0),
    ];
    assert_eq!(placement(Some(&saved), &screens, 1).unwrap().0, 1);
}

use super::store::{Preferences, Sample};

#[test]
fn preferences_restore_the_latest_normal_bounds_and_zoom_separately() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("config/window-state.json");
    let display = screen("built-in", 0.0, 25.0, 1512.0, 870.0);
    let bounds = Rect {
        x: 100.0,
        y: 125.0,
        width: 1100.0,
        height: 700.0,
    };
    let mut prefs = Preferences::load(Some(path.clone()));
    prefs.observe(Sample::Normal(display.clone(), bounds));
    prefs.observe(Sample::Maximized);
    // Minimized/fullscreen events must never replace the last usable frame.
    prefs.observe(Sample::Ignore);
    prefs.save().unwrap();
    let mut restored = Preferences::load(Some(path.clone()));
    assert_eq!(
        restored.current().unwrap(),
        &SavedWindow {
            maximized: true,
            ..SavedWindow::capture(&display, bounds)
        }
    );
    // Saving an unchanged state does not touch the file.
    let modified = std::fs::metadata(&path).unwrap().modified().unwrap();
    restored.save().unwrap();
    assert_eq!(
        std::fs::metadata(&path).unwrap().modified().unwrap(),
        modified
    );
    restored.observe(Sample::Normal(display, bounds));
    restored.save().unwrap();
    assert!(!Preferences::load(Some(path)).current().unwrap().maximized);
}

#[test]
fn invalid_preferences_and_missing_monitors_use_a_valid_default() {
    let screens = [
        screen("unusable", 0.0, 0.0, 0.0, 0.0),
        screen("built-in", 0.0, 25.0, 1512.0, 870.0),
    ];
    let mut saved = SavedWindow::capture(&screens[1], screens[1].work_area);
    for invalid in [0.0, -1.0, f64::NAN, f64::INFINITY] {
        saved.bounds.width = invalid;
        assert_eq!(
            placement(Some(&saved), &screens, 100).unwrap(),
            (1, screens[1].work_area)
        );
    }
    assert!(placement(None, &[], 0).is_none());
    assert!(placement(None, &screens[..1], 0).is_none());
}

#[test]
fn missing_corrupt_oversized_and_invalid_settings_do_not_prevent_new_geometry() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("window-state.json");
    assert!(Preferences::load(Some(path.clone())).current().is_none());
    for data in [b"not json".to_vec(), vec![b' '; 8193],
        br#"{"bounds":{"x":0,"y":0,"width":0,"height":100},"display":{"name":null,"origin":[0,0]},"maximized":false}"#.to_vec()] {
        std::fs::write(&path, data).unwrap();
        let mut prefs = Preferences::load(Some(path.clone()));
        assert!(prefs.current().is_none());
        let screen = screen("built-in", 0.0, 25.0, 1512.0, 870.0);
        prefs.observe(Sample::Normal(screen.clone(), screen.work_area));
        prefs.save().unwrap();
        assert!(Preferences::load(Some(path.clone())).current().is_some());
    }
}

#[test]
fn failed_write_keeps_the_snapshot_for_a_later_retry() {
    let dir = tempfile::tempdir().unwrap();
    let parent = dir.path().join("config");
    std::fs::write(&parent, "blocked").unwrap();
    let path = parent.join("window-state.json");
    let mut prefs = Preferences::load(Some(path.clone()));
    let screen = screen("built-in", 0.0, 25.0, 1512.0, 870.0);
    prefs.observe(Sample::Normal(screen.clone(), screen.work_area));
    assert!(prefs.save().is_err());
    assert!(prefs.current().is_some());
    std::fs::remove_file(parent).unwrap();
    prefs.save().unwrap();
    assert_eq!(Preferences::load(Some(path)).current(), prefs.current());
}

#[test]
fn special_states_and_invalid_samples_cannot_erase_normal_geometry() {
    let mut prefs = Preferences::load(None);
    prefs.observe(Sample::Maximized);
    prefs.observe(Sample::Ignore);
    assert!(prefs.current().is_none());
    let screen = screen("built-in", 0.0, 25.0, 1512.0, 870.0);
    prefs.observe(Sample::Normal(screen.clone(), screen.work_area));
    let normal = prefs.current().cloned();
    prefs.observe(Sample::Ignore);
    prefs.observe(Sample::Normal(
        screen,
        Rect {
            x: 0.0,
            y: 0.0,
            width: 0.0,
            height: 100.0,
        },
    ));
    assert_eq!(prefs.current(), normal.as_ref());
    prefs.save().unwrap();
}
