//! Webview coordinates have a top-left origin on both desktop backends.
//! Win32 positions children in physical pixels, GTK in logical pixels.

#[derive(Clone, Copy, PartialEq)]
pub(super) struct Rect {
    pub x: i32,
    pub y: i32,
    pub width: i32,
    pub height: i32,
}

impl Rect {
    pub fn from_css([x, y, width, height]: [f64; 4], scale: f64) -> Result<Self, String> {
        fn coordinate(value: f64) -> Result<i32, String> {
            let rounded = value.round();
            if !(i32::MIN as f64..=i32::MAX as f64).contains(&rounded) {
                return Err("canvas geometry exceeds native coordinate range".into());
            }
            Ok(rounded as i32)
        }
        // Match the backing-store resize, which rounds the extent independently
        // of the origin. A subpixel pane still needs a nonzero native surface.
        Ok(Self {
            x: coordinate(x * scale)?,
            y: coordinate(y * scale)?,
            width: coordinate(width * scale)?.max(1),
            height: coordinate(height * scale)?.max(1),
        })
    }

    /// The clip is absolute in the DOM and local to the child in native APIs.
    /// Round shared edges once, including at a fractional monitor scale.
    pub fn local_clip(self, [x, y, width, height]: [f64; 4], scale: f64) -> Self {
        let local = |edge: f64, start: i32, extent: i32| {
            ((edge * scale).round() - f64::from(start)).clamp(0.0, f64::from(extent)) as i32
        };
        let left = local(x, self.x, self.width);
        let top = local(y, self.y, self.height);
        Self {
            x: left,
            y: top,
            width: local(x + width, self.x, self.width) - left,
            height: local(y + height, self.y, self.height) - top,
        }
    }

    /// Report measured native bounds, with the same fields as the Apple layer.
    pub fn geometry(
        self,
        id: &str,
        additional: usize,
        window: (i32, i32),
        native_units_per_css_px: f64,
        dpr: f64,
        hidden: bool,
    ) -> serde_json::Value {
        let css = |v| f64::from(v) / native_units_per_css_px;
        serde_json::json!({
            "outputId": id, "x": css(self.x), "nativeY": css(self.y),
            "cssX": css(self.x), "cssY": css(self.y),
            "width": css(self.width), "height": css(self.height), "dpr": dpr,
            "deviceWidth": (css(self.width) * dpr).round(),
            "deviceHeight": (css(self.height) * dpr).round(),
            "windowX": css(self.x), "windowTopY": css(self.y),
            "windowWidth": css(window.0), "windowHeight": css(window.1),
            "masksToBounds": true, "hidden": hidden, "liveAdditionalOutputs": additional,
        })
    }
}
