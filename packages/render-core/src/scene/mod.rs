// Rust scene mirror: a flat shape pool kept in sync with the engine via the
// binary delta boundary. This is the READER half — the TS `DeltaSerializer`
// writes buffers, `apply_delta` applies them onto a `ShapesPool`.

pub mod apply_delta;
pub mod apply_delta_v2;
pub mod dump;
pub mod modifiers;
pub mod paint_data;
pub mod shape;
pub mod shapes_pool;

pub use apply_delta::{apply_delta, DeltaError};
// The v2 reader's error/result types collide by name with v1's — consumers
// take them from the module path (`scene::apply_delta_v2::{DeltaError, …}`)
// until v1 is deleted in A.8.
pub use apply_delta_v2::apply_delta_v2;
pub use dump::{dump_json, dump_json_v2};
pub use shape::{Kind, Shape};
pub use shapes_pool::{ShapesPool, ROOT_PARENT};
