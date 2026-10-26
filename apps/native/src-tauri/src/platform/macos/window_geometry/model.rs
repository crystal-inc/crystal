use serde::{Deserialize, Serialize};

#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
pub(super) struct Rect {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub(super) struct Display {
    pub name: Option<String>,
    pub origin: [f64; 2],
}

#[derive(Clone, Debug)]
pub(super) struct Screen {
    pub display: Display,
    pub work_area: Rect,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub(super) struct SavedWindow {
    /// Outer frame in logical pixels, relative to this display's work area.
    pub bounds: Rect,
    pub display: Display,
    pub maximized: bool,
}

pub(super) fn placement(
    saved: Option<&SavedWindow>,
    screens: &[Screen],
    fallback: usize,
) -> Option<(usize, Rect)> {
    let saved = saved.filter(|saved| saved.valid());
    let preferred = saved.and_then(|saved| display_index(&saved.display, screens));
    let index = preferred
        .filter(|index| screens[*index].valid())
        .or_else(|| {
            screens
                .get(fallback)
                .filter(|screen| screen.valid())
                .map(|_| fallback)
        })
        .or_else(|| screens.iter().position(Screen::valid))?;
    let screen = &screens[index];
    let width = screen.work_area.width;
    let height = screen.work_area.height;
    let bounds = saved.map(|saved| saved.bounds).unwrap_or(Rect {
        x: (width - width.min(2200.0)) / 2.0,
        y: (height - height.min(1400.0)) / 2.0,
        width: width.min(2200.0),
        height: height.min(1400.0),
    });
    let fitted_width = bounds.width.min(width);
    let fitted_height = bounds.height.min(height);
    Some((
        index,
        Rect {
            x: screen.work_area.x + bounds.x.clamp(0.0, width - fitted_width),
            y: screen.work_area.y + bounds.y.clamp(0.0, height - fitted_height),
            width: fitted_width,
            height: fitted_height,
        },
    ))
}

fn display_index(display: &Display, screens: &[Screen]) -> Option<usize> {
    if let Some(index) = screens.iter().position(|screen| screen.display == *display) {
        return Some(index);
    }
    // Names survive DPI/layout changes. Identical display names are ambiguous:
    // leave those to the current monitor rather than choosing an arbitrary one.
    let name = display.name.as_ref()?;
    let mut matching = screens
        .iter()
        .enumerate()
        .filter(|(_, screen)| screen.display.name.as_ref() == Some(name));
    let (index, _) = matching.next()?;
    matching.next().is_none().then_some(index)
}

impl Rect {
    pub fn valid(&self) -> bool {
        self.x.is_finite()
            && self.y.is_finite()
            && self.width.is_finite()
            && self.height.is_finite()
            && self.width > 0.0
            && self.height > 0.0
    }
}

impl Screen {
    fn valid(&self) -> bool {
        self.work_area.valid()
    }
}

impl SavedWindow {
    pub fn valid(&self) -> bool {
        self.bounds.valid() && self.display.origin.iter().all(|value| value.is_finite())
    }

    pub fn capture(screen: &Screen, outer: Rect) -> Self {
        Self {
            bounds: Rect {
                x: outer.x - screen.work_area.x,
                y: outer.y - screen.work_area.y,
                width: outer.width,
                height: outer.height,
            },
            display: screen.display.clone(),
            maximized: false,
        }
    }
}
