// Rust scene mirror: a flat shape pool kept in sync with the engine via the
// binary delta boundary. This is the READER half: the TS `DeltaSerializerV2`
// writes buffers, `apply_delta_v2` applies them onto a `ShapesPool`.

pub mod apply_delta_v2;
pub mod chrome_state;
pub(crate) mod component_set;
pub mod dump;
pub mod modifiers;
pub mod paint_data;
pub(crate) mod path_bounds;
pub mod path_simplify;
pub(crate) mod resource_accounting;
pub mod shape;
pub mod shapes_pool;
pub mod versioned;

pub use apply_delta_v2::{apply_delta_v2, AppliedDelta, DeltaError};
pub use chrome_state::{
    decode_chrome, ChromeBox as ChromeStateBox, ChromeContourVertex, ChromeCornerHandles,
    ChromeCursor, ChromeLabel, ChromeLabelAlign, ChromeLayoutGrid, ChromeMeasureLine,
    ChromePathVertex, ChromePenGuide, ChromeRemoteSelection, ChromeSelection, ChromeState,
    SnapLine,
};
pub use dump::dump_json_v2;
pub use shape::{Kind, PropValue, Shape};
pub use shapes_pool::{PinnedShapes, ShapesPool, ROOT_PARENT};
pub use versioned::{PinRegistry, ScenePin, VersionHistory};
