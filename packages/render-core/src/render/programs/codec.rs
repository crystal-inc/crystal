//! The program-definition registration payload (the shared contract,
//! "Program definition registration"), little-endian:
//!
//! ```text
//! wireId u32 | role u8 (0 fill, 1 effect) | flags u8 (bit0 hasPass) | pad u16 | bleed f32 |
//! sourceLen u32 | source utf8 | inputCount u16 | inputCount × (nameLen u16 | name utf8 | floatCount u8) |
//! [if hasPass] passLen u32 | pass utf8 | resolutionScale f32
//! ```
//!
//! Decoding checks only the SHAPE of the bytes (lengths, UTF-8, known role and
//! flags, nothing trailing). What a definition may contain (source size, knob
//! count, bleed, reserved names) is the store's to refuse, so one rule is
//! stated once.

#[cfg(any(test, not(feature = "blood")))]
use super::{PassDef, ProgramDef, Role};

#[cfg(feature = "blood")]
#[path = "codec_blood.rs"]
mod blood_decode;
#[cfg(feature = "blood")]
pub fn decode_program_definition(bytes: &[u8]) -> Result<(u32, super::ProgramDef), String> {
    blood_decode::decode_program_definition(bytes)
}

/// The one flag bit the contract defines.
const FLAG_HAS_PASS: u8 = 1;

#[cfg(not(feature = "blood"))]
struct Reader<'a> {
    bytes: &'a [u8],
    at: usize,
}

#[cfg(not(feature = "blood"))]
impl<'a> Reader<'a> {
    fn take(&mut self, n: usize, what: &str) -> Result<&'a [u8], String> {
        let end = self
            .at
            .checked_add(n)
            .filter(|end| *end <= self.bytes.len())
            .ok_or_else(|| format!("truncated at {what} (offset {})", self.at))?;
        let out = &self.bytes[self.at..end];
        self.at = end;
        Ok(out)
    }

    fn u8(&mut self, what: &str) -> Result<u8, String> {
        Ok(self.take(1, what)?[0])
    }

    fn u16(&mut self, what: &str) -> Result<u16, String> {
        let b = self.take(2, what)?;
        Ok(u16::from_le_bytes([b[0], b[1]]))
    }

    fn u32(&mut self, what: &str) -> Result<u32, String> {
        let b = self.take(4, what)?;
        Ok(u32::from_le_bytes([b[0], b[1], b[2], b[3]]))
    }

    fn f32(&mut self, what: &str) -> Result<f32, String> {
        Ok(f32::from_bits(self.u32(what)?))
    }

    fn utf8(&mut self, len: usize, what: &str) -> Result<String, String> {
        let bytes = self.take(len, what)?;
        std::str::from_utf8(bytes)
            .map(str::to_owned)
            .map_err(|_| format!("{what} is not UTF-8"))
    }
}

/// The wire id at the head of a payload, when it has one. Lets a caller
/// attribute a malformed payload's diagnostic to the program it names.
pub fn program_definition_wire_id(bytes: &[u8]) -> Option<u32> {
    let head = bytes.get(..4)?;
    Some(u32::from_le_bytes([head[0], head[1], head[2], head[3]]))
}

/// Decode one registration payload into its wire id and definition.
#[cfg(not(feature = "blood"))]
pub fn decode_program_definition(bytes: &[u8]) -> Result<(u32, ProgramDef), String> {
    let mut r = Reader { bytes, at: 0 };
    let wire_id = r.u32("wireId")?;
    let role = match r.u8("role")? {
        0 => Role::Fill,
        1 => Role::Effect,
        other => return Err(format!("unknown role {other}")),
    };
    let flags = r.u8("flags")?;
    if flags & !FLAG_HAS_PASS != 0 {
        return Err(format!("unknown flags {flags:#04x}"));
    }
    r.u16("pad")?;
    let bleed = r.f32("bleed")?;
    let source_len = r.u32("sourceLen")? as usize;
    let source = r.utf8(source_len, "source")?;
    let input_count = r.u16("inputCount")?;
    let mut inputs = Vec::with_capacity(usize::from(input_count).min(super::MAX_INPUTS + 1));
    for _ in 0..input_count {
        let name_len = usize::from(r.u16("input nameLen")?);
        let name = r.utf8(name_len, "input name")?;
        let floats = r.u8("input floatCount")?;
        inputs.push((name, floats));
    }
    let pass = if flags & FLAG_HAS_PASS != 0 {
        let pass_len = r.u32("passLen")? as usize;
        let source = r.utf8(pass_len, "pass source")?;
        let resolution_scale = r.f32("resolutionScale")?;
        Some(PassDef {
            source,
            resolution_scale,
        })
    } else {
        None
    };
    if r.at != bytes.len() {
        return Err(format!("{} trailing bytes", bytes.len() - r.at));
    }
    Ok((
        wire_id,
        ProgramDef {
            role,
            source,
            inputs,
            pass,
            bleed,
        },
    ))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn fixture() -> Vec<u8> {
        std::fs::read(
            std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
                .join("tests/fixtures/program-definition.bin"),
        )
        .expect("read program-definition.bin")
    }

    /// What `tests/fixtures/program-definition.bin` encodes. The TypeScript
    /// encoder's twin test must produce these exact bytes from this definition.
    fn fixture_definition() -> ProgramDef {
        ProgramDef {
            role: Role::Fill,
            source: "half4 main(float2 p) { return half4(tint.rgb * state.eval(p).r * speed, 1); }"
                .into(),
            inputs: vec![("speed".into(), 1), ("tint".into(), 4)],
            pass: Some(PassDef {
                source: "half4 main(float2 p) { return firstFrame > 0.5 ? half4(0) : prev.eval(p) + half4(0.01); }"
                    .into(),
                resolution_scale: 0.5,
            }),
            bleed: 0.0,
        }
    }

    #[test]
    fn decodes_the_fixture() {
        let (wire_id, def) = decode_program_definition(&fixture()).unwrap();
        assert_eq!(wire_id, 7);
        assert_eq!(def, fixture_definition());
    }

    #[test]
    fn rejects_truncated_bytes() {
        let bytes = fixture();
        for len in 0..bytes.len() {
            assert!(
                decode_program_definition(&bytes[..len]).is_err(),
                "a payload cut to {len} bytes decoded"
            );
        }
    }

    #[test]
    fn rejects_trailing_bytes() {
        let mut bytes = fixture();
        bytes.push(0);
        assert!(decode_program_definition(&bytes).is_err());
    }

    #[test]
    fn rejects_an_unknown_role_or_flag() {
        let mut role = fixture();
        role[4] = 2;
        assert!(decode_program_definition(&role).is_err());
        let mut flags = fixture();
        flags[5] |= 0b10;
        assert!(decode_program_definition(&flags).is_err());
    }

    #[test]
    fn decodes_an_effect_without_a_pass() {
        let source = b"half4 main(float2 p) { return content.eval(p); }";
        let mut bytes = Vec::new();
        bytes.extend_from_slice(&3u32.to_le_bytes());
        bytes.extend_from_slice(&[1, 0, 0, 0]);
        bytes.extend_from_slice(&12.5f32.to_le_bytes());
        bytes.extend_from_slice(&(source.len() as u32).to_le_bytes());
        bytes.extend_from_slice(source);
        bytes.extend_from_slice(&0u16.to_le_bytes());
        let (wire_id, def) = decode_program_definition(&bytes).unwrap();
        assert_eq!(wire_id, 3);
        assert_eq!(def.role, Role::Effect);
        assert_eq!(def.bleed, 12.5);
        assert!(def.inputs.is_empty());
        assert!(def.pass.is_none());
    }

    #[test]
    fn a_huge_declared_length_is_refused_without_allocating_it() {
        let mut bytes = fixture();
        bytes[12..16].copy_from_slice(&u32::MAX.to_le_bytes());
        assert!(decode_program_definition(&bytes).is_err());
    }
}
