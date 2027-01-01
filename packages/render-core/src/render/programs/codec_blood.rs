//! Materialize validated wire ranges into the existing Rust registration
//! types. The parser owns framing, UTF-8 validation and diagnostic locations.
use super::super::{PassDef, ProgramDef, Role};
use super::FLAG_HAS_PASS;
use crate::blood::CallbackHost;

#[derive(Default)]
#[repr(C)]
struct WireDefinition {
    id: u32,
    bleed: f32,
    source_start: usize,
    source_len: usize,
    pass_start: usize,
    pass_len: usize,
    diagnostic_offset: usize,
    scale: f32,
    role: u8,
    flags: u8,
    diagnostic_field: u8,
}

struct Knob {
    start: usize,
    length: usize,
    floats: u8,
}

unsafe extern "C" {
    fn crystal_program_decode_definition(
        bytes: *const u8,
        len: usize,
        handle: u64,
        out: *mut WireDefinition,
    ) -> u8;
}

#[unsafe(no_mangle)]
unsafe extern "C" fn crystal_program_receive_knob(
    handle: u64,
    start: usize,
    length: usize,
    floats: u8,
) {
    // SAFETY: this is the call-local sink lent by decode_program_definition.
    let knobs = unsafe {
        &mut *std::ptr::with_exposed_provenance_mut::<CallbackHost<Vec<Knob>>>(handle as usize)
    };
    knobs.invoke(|knobs| {
        knobs.push(Knob {
            start,
            length,
            floats,
        });
    });
}

pub(in super::super) fn decode_program_definition(
    bytes: &[u8],
) -> Result<(u32, ProgramDef), String> {
    let mut knobs = CallbackHost::new(Vec::<Knob>::new());
    let mut wire = WireDefinition::default();
    let handle = std::ptr::from_mut(&mut knobs).expose_provenance() as u64;
    // SAFETY: Blood reads the payload and calls the sink synchronously. Neither
    // the slice nor the sink escapes this registration call.
    let error = crate::blood::checked(|| unsafe {
        crystal_program_decode_definition(bytes.as_ptr(), bytes.len(), handle, &mut wire)
    });
    let knobs = knobs.finish();
    if error != 0 {
        let fields = [
            "wireId",
            "role",
            "flags",
            "pad",
            "bleed",
            "sourceLen",
            "source",
            "inputCount",
            "input nameLen",
            "input name",
            "input floatCount",
            "passLen",
            "pass source",
            "resolutionScale",
        ];
        return Err(match error {
            1 => format!(
                "truncated at {} (offset {})",
                fields[wire.diagnostic_field as usize], wire.diagnostic_offset
            ),
            2 => format!("unknown role {}", wire.role),
            3 => format!("unknown flags {:#04x}", wire.flags),
            4 => format!("{} is not UTF-8", fields[wire.diagnostic_field as usize]),
            5 => format!("{} trailing bytes", bytes.len() - wire.diagnostic_offset),
            _ => unreachable!("invalid program decoder status {error}"),
        });
    }

    let text = |start, len| {
        std::str::from_utf8(&bytes[start..start + len])
            .expect("validated program text")
            .to_owned()
    };
    Ok((
        wire.id,
        ProgramDef {
            role: if wire.role == 0 {
                Role::Fill
            } else {
                Role::Effect
            },
            source: text(wire.source_start, wire.source_len),
            inputs: knobs
                .into_iter()
                .map(|knob| (text(knob.start, knob.length), knob.floats))
                .collect(),
            pass: (wire.flags & FLAG_HAS_PASS != 0).then(|| PassDef {
                source: text(wire.pass_start, wire.pass_len),
                resolution_scale: wire.scale,
            }),
            bleed: wire.bleed,
        },
    ))
}
