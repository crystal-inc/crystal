//! Value-only program ABI. Rust retains Skia reflection and shader/state
//! handles. Blood builds their uniform bytes and decides when a state steps.
use skia_safe::{Data, RuntimeEffect};

use super::{BuiltinInputs, BUILTIN_NAMES};

#[derive(Clone, Copy)]
#[repr(C)]
struct PointerValue {
    xy: [f32; 2],
    present: bool,
}

impl From<Option<[f32; 2]>> for PointerValue {
    fn from(value: Option<[f32; 2]>) -> Self {
        Self {
            xy: value.unwrap_or_default(),
            present: value.is_some(),
        }
    }
}

#[repr(C)]
struct ShaderInputs {
    time: f32,
    size: [f32; 2],
    pointer: PointerValue,
    previous: PointerValue,
    pressed: bool,
    pixel_scale: f32,
    buffer: [f32; 2],
    has_buffer: bool,
    first_frame: bool,
    has_first_frame: bool,
}

#[derive(Default)]
#[repr(C)]
struct UniformSlot {
    offset: usize,
    floats: usize,
}

#[repr(C)]
struct KnobSlot {
    uniform: UniformSlot,
    count: usize,
}

#[repr(C)]
pub(super) struct StateStamp {
    pub(super) key: u64,
    pub(super) frame: u64,
    pub(super) layer: [f32; 2],
    pub(super) dims: [i32; 2],
}

#[repr(C)]
pub(super) struct StateVictim {
    key: u64,
    last_frame: u64,
    pub(super) bytes: usize,
}

impl StateVictim {
    pub(super) fn new((node, wire): (u32, u32), last_frame: u64, bytes: usize) -> Self {
        Self {
            key: (u64::from(node) << 32) | u64::from(wire),
            last_frame,
            bytes,
        }
    }

    pub(super) fn key(&self) -> (u32, u32) {
        ((self.key >> 32) as u32, self.key as u32)
    }
}

unsafe extern "C" {
    fn crystal_program_pack_uniforms(
        inputs: *const ShaderInputs,
        builtins: *const UniformSlot,
        builtin_len: usize,
        input_slots: *const KnobSlot,
        input_len: usize,
        knobs: *const f32,
        knobs_len: usize,
        bytes: *mut u8,
        bytes_len: usize,
    );
    fn crystal_program_linear_scale(sx: f32, sy: f32, kx: f32, ky: f32) -> f32;
    fn crystal_program_pointer_bits(x: f32, y: f32, flags: u32) -> u32;
    fn crystal_program_pointer_changed(
        previous: *const PointerValue,
        current: *const PointerValue,
        input: *const PointerValue,
        pressed: bool,
        input_pressed: bool,
    ) -> bool;
    fn crystal_program_state_size(w: f32, h: f32, scale: f32, cap: i32, out: *mut [i32; 2]);
    fn crystal_program_state_action(held: *const StateStamp, want: *const StateStamp) -> u8;
    fn crystal_program_admit_bake(
        count: *mut u32,
        spent: *mut usize,
        bytes: usize,
        max_count: u32,
        max_bytes: usize,
    ) -> bool;
    fn crystal_program_read_builtins(source: *const u8, len: usize) -> u8;
    fn crystal_program_state_admitted(existing: usize, added: usize, limit: usize) -> bool;
    fn crystal_program_state_victims(cold: *mut StateVictim, len: usize, need: usize) -> usize;
}

pub(super) fn state_admitted(existing: usize, added: usize, limit: usize) -> bool {
    crate::blood::checked(|| unsafe { crystal_program_state_admitted(existing, added, limit) })
}

pub(super) fn state_victims(cold: &mut [StateVictim], need: usize) -> &[StateVictim] {
    let count = crate::blood::checked(|| unsafe {
        crystal_program_state_victims(cold.as_mut_ptr(), cold.len(), need)
    });
    &cold[..count]
}

pub(super) fn read_builtins(source: &str) -> u8 {
    let bits = crate::blood::checked(|| unsafe {
        crystal_program_read_builtins(source.as_ptr(), source.len())
    });
    assert!(bits <= 3, "a Rust shader string is valid UTF-8");
    bits
}

pub(super) fn shader_uniforms(
    effect: &RuntimeEffect,
    inputs: &BuiltinInputs,
    buffer: Option<(i32, i32)>,
    first_frame: Option<bool>,
    declared: &[(String, u8)],
    knobs: &[f32],
) -> Data {
    let slot = |name| {
        effect
            .uniforms()
            .iter()
            .find(|uniform| uniform.name() == name)
            .map_or_else(UniformSlot::default, |uniform| UniformSlot {
                offset: uniform.offset(),
                floats: uniform.size_in_bytes() / 4,
            })
    };
    let builtins: [UniformSlot; 9] = std::array::from_fn(|i| {
        let name =
            BUILTIN_NAMES
                .get(i)
                .copied()
                .unwrap_or(if i == 7 { "bufSize" } else { "firstFrame" });
        slot(name)
    });
    let declared: Vec<_> = declared
        .iter()
        .map(|(name, count)| KnobSlot {
            uniform: slot(name.as_str()),
            count: usize::from(*count),
        })
        .collect();
    let values = ShaderInputs {
        time: inputs.time_s,
        size: inputs.size,
        pointer: inputs.pointer.into(),
        previous: inputs.prev_pointer.into(),
        pressed: inputs.pressed,
        pixel_scale: inputs.pixel_scale,
        buffer: buffer.map_or([0.; 2], |(w, h)| [w as f32, h as f32]),
        has_buffer: buffer.is_some(),
        first_frame: first_frame.unwrap_or(false),
        has_first_frame: first_frame.is_some(),
    };
    let mut bytes = vec![0; effect.uniform_size()];
    crate::blood::checked(|| unsafe {
        crystal_program_pack_uniforms(
            &values,
            builtins.as_ptr(),
            builtins.len(),
            declared.as_ptr(),
            declared.len(),
            knobs.as_ptr(),
            knobs.len(),
            bytes.as_mut_ptr(),
            bytes.len(),
        )
    });
    Data::new_copy(&bytes)
}

pub(super) fn linear_scale(sx: f32, sy: f32, kx: f32, ky: f32) -> f32 {
    crate::blood::checked(|| unsafe { crystal_program_linear_scale(sx, sy, kx, ky) })
}

pub(super) fn pointer_bits(x: f32, y: f32, flags: u32) -> u32 {
    crate::blood::checked(|| unsafe { crystal_program_pointer_bits(x, y, flags) })
}

pub(super) fn pointer_changed(
    previous: Option<[f32; 2]>,
    current: Option<[f32; 2]>,
    input: Option<[f32; 2]>,
    pressed: bool,
    input_pressed: bool,
) -> bool {
    crate::blood::checked(|| unsafe {
        crystal_program_pointer_changed(
            &previous.into(),
            &current.into(),
            &input.into(),
            pressed,
            input_pressed,
        )
    })
}

pub(super) fn state_size(w: f32, h: f32, scale: f32, cap: i32) -> (i32, i32) {
    let mut out = [0; 2];
    crate::blood::checked(|| unsafe { crystal_program_state_size(w, h, scale, cap, &mut out) });
    (out[0], out[1])
}

pub(super) enum StateAction {
    Restart,
    Step,
    Reuse,
}

pub(super) fn state_action(held: &StateStamp, want: &StateStamp) -> StateAction {
    match crate::blood::checked(|| unsafe { crystal_program_state_action(held, want) }) {
        0 => StateAction::Restart,
        1 => StateAction::Step,
        2 => StateAction::Reuse,
        other => unreachable!("invalid program state action {other}"),
    }
}

pub(super) fn admit_bake(
    (count, spent): &mut (u32, usize),
    bytes: usize,
    max_count: u32,
    max_bytes: usize,
) -> bool {
    crate::blood::checked(|| unsafe {
        crystal_program_admit_bake(count, spent, bytes, max_count, max_bytes)
    })
}
