use std::{sync::Mutex, time::Duration};

pub(super) async fn after_deadline(fallback: impl FnOnce()) {
    tokio::time::sleep(Duration::from_secs(2)).await;
    fallback();
}

#[derive(Default)]
pub(crate) struct Reveal(Mutex<WindowState>);

#[derive(Default)]
struct WindowState {
    shown: bool,
    focus_requested: bool,
}

impl Reveal {
    pub(crate) fn defer_focus(&self) -> bool {
        let mut state = self.0.lock().unwrap_or_else(|e| e.into_inner());
        if state.shown {
            return false;
        }
        state.focus_requested = true;
        true
    }

    // Reveals are serialized on the main thread. Never hold the focus
    // request lock across a window call. None means the deadline.
    pub(super) fn apply<E>(
        &self,
        theme: Option<bool>,
        paint: impl FnOnce(Option<bool>),
        show: impl FnOnce() -> Result<(), E>,
    ) -> Result<bool, E> {
        let first = !self.0.lock().unwrap_or_else(|e| e.into_inner()).shown;
        if first || theme.is_some() {
            paint(theme);
        }
        if first {
            show()?;
            let mut state = self.0.lock().unwrap_or_else(|e| e.into_inner());
            state.shown = true;
            return Ok(std::mem::take(&mut state.focus_requested));
        }
        Ok(false)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{cell::Cell, time::Instant};

    #[test]
    fn early_links_focus_once_after_the_first_successful_paint() {
        for theme in [Some(false), Some(true), None] {
            let reveal = Reveal::default();
            assert!(reveal.defer_focus());
            assert!(reveal.apply(theme, |_| {}, || Err(())).is_err());
            assert!(reveal.defer_focus());
            let painted = Cell::new(false);
            let focus = reveal
                .apply(
                    theme,
                    |_| painted.set(true),
                    || {
                        assert!(painted.get());
                        Ok::<_, ()>(())
                    },
                )
                .unwrap();
            assert!(focus);
            assert!(!reveal.defer_focus());
            assert!(!reveal.apply(None, |_| panic!(), || Err(())).unwrap());
        }
    }

    #[tokio::test]
    async fn a_page_that_never_calls_native_still_gets_a_window() {
        let reveal = Reveal::default();
        let shown = Cell::new(false);
        let start = Instant::now();
        after_deadline(|| {
            reveal
                .apply(
                    None,
                    |theme| assert_eq!(theme, None),
                    || {
                        shown.set(true);
                        Ok::<_, ()>(())
                    },
                )
                .unwrap();
        })
        .await;
        assert!(shown.get());
        assert!(start.elapsed() >= Duration::from_secs(2));
    }

    #[test]
    fn late_theme_changes_never_reopen_a_hidden_window() {
        for first in [Some(false), None] {
            let reveal = Reveal::default();
            let mut paints = Vec::new();
            let mut shows = 0;
            for event in [first, None, Some(true), Some(false)] {
                reveal
                    .apply(
                        event,
                        |theme| paints.push(theme),
                        || {
                            shows += 1;
                            Ok::<_, ()>(())
                        },
                    )
                    .unwrap();
            }
            assert_eq!(shows, 1);
            assert_eq!(paints, [first, Some(true), Some(false)]);
        }
    }

    #[test]
    fn failed_show_does_not_consume_the_deadline() {
        let reveal = Reveal::default();
        assert!(reveal.apply(Some(true), |_| {}, || Err(())).is_err());
        let mut shown = false;
        reveal
            .apply(
                None,
                |_| {},
                || {
                    shown = true;
                    Ok::<_, ()>(())
                },
            )
            .unwrap();
        assert!(shown);
    }
}
