// The render loop: the timesliced frame scheduler that turns a stream of
// scheduled tiles (D.2's `PendingTiles`) into per-frame work bounded by a time
// budget. The actual tile painting is injected as a callback — D.5 plugs in the
// real Skia raster.
//
// Model: Penpot `render-wasm/src/render.rs`.

pub mod arrows;
pub mod effects;
mod frame;
pub mod geometry;
pub mod images;
pub mod instances;
pub mod paint;
pub mod paints;
pub mod strokes;

pub use frame::{run_frame, run_reindex, Clock, FrameType};
pub use images::{draw_image, EmptyImageProvider, ImageProvider};
pub use instances::{
    draw_instance, snapshot_base_matrix, snapshot_factor, EmptyInstanceProvider, InstanceProvider,
};
pub use paint::{paint_tile, snapshot_variant, Viewport};
pub use paints::{skia_blend, skia_paint};
pub use strokes::{draw_shape_strokes, draw_shape_strokes_dashed, DashPattern};
