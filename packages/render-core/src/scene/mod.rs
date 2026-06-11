// Rust scene mirror: a flat shape pool kept in sync with the engine via the
// binary delta boundary. This is the READER half — the TS `DeltaSerializer`
// writes buffers, `apply_delta` applies them onto a `ShapesPool`.

pub mod apply_delta;
pub mod dump;
pub mod modifiers;
pub mod shape;
pub mod shapes_pool;

pub use apply_delta::{apply_delta, DeltaError};
pub use dump::dump_json;
pub use shape::{Kind, Shape};
pub use shapes_pool::{ShapesPool, ROOT_PARENT};
