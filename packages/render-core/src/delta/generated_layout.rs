// GENERATED — edit schema/delta-v1.json
#![allow(dead_code)]

// Magic 'GLZD' bytes read little-endian as a u32.
pub const DELTA_MAGIC_LE: u32 = 0x445a4c47;
pub const DELTA_MAGIC_BYTES: [u8; 4] = [0x47, 0x4c, 0x5a, 0x44];
pub const DELTA_VERSION: u16 = 1;

pub const HEADER_SIZE: usize = 12;
pub const RECORD_TAG_SIZE: usize = 4;
pub const UPSERT_SIZE: usize = 56;
pub const REMOVE_SIZE: usize = 4;

pub const OP_UPSERT: u8 = 1;
pub const OP_REMOVE: u8 = 2;
pub const OP_REORDER: u8 = 3;

pub const KIND_RECT: u8 = 1;
pub const KIND_FRAME: u8 = 2;

// Flag-mask bits, derived from the schema's `bits` declarations (1 << index).
pub const HEADER_FLAG_BULK: u16 = 0x01;
pub const UPSERT_FLAG_VISIBLE: u8 = 0x01;
pub const UPSERT_FLAG_CLIP_CONTENT: u8 = 0x02;

// Offsets relative to the start of the UPSERT body (after the 4 B tag).
pub const OFFSET_ID: usize = 0;
pub const OFFSET_PARENT: usize = 4;
pub const OFFSET_KIND: usize = 8;
pub const OFFSET_FLAGS: usize = 9;
pub const OFFSET__PAD: usize = 10;
pub const OFFSET_X: usize = 12;
pub const OFFSET_Y: usize = 16;
pub const OFFSET_W: usize = 20;
pub const OFFSET_H: usize = 24;
pub const OFFSET_ROTATION: usize = 28;
pub const OFFSET_OPACITY: usize = 32;
pub const OFFSET_FILLRGBA: usize = 36;
pub const OFFSET_CORNERRADIUS: usize = 40;

#[derive(Debug, Clone, PartialEq)]
pub struct UpsertRecord {
    pub id: u32,
    pub parent: u32,
    pub kind: u8,
    pub flags: u8,
    pub x: f32,
    pub y: f32,
    pub w: f32,
    pub h: f32,
    pub rotation: f32,
    pub opacity: f32,
    pub fill_rgba: u32,
    pub corner_radius: [f32; 4],
}

/// Read an UPSERT body at `off` (relative to the start of the body, i.e. after
/// the 4 B tag). Little-endian (WASM is LE).
pub fn read_upsert(buf: &[u8], off: usize) -> UpsertRecord {
    UpsertRecord {
        id: u32::from_le_bytes([buf[off + OFFSET_ID], buf[off + OFFSET_ID + 1], buf[off + OFFSET_ID + 2], buf[off + OFFSET_ID + 3]]),
        parent: u32::from_le_bytes([buf[off + OFFSET_PARENT], buf[off + OFFSET_PARENT + 1], buf[off + OFFSET_PARENT + 2], buf[off + OFFSET_PARENT + 3]]),
        kind: buf[off + OFFSET_KIND],
        flags: buf[off + OFFSET_FLAGS],
        x: f32::from_le_bytes([buf[off + OFFSET_X], buf[off + OFFSET_X + 1], buf[off + OFFSET_X + 2], buf[off + OFFSET_X + 3]]),
        y: f32::from_le_bytes([buf[off + OFFSET_Y], buf[off + OFFSET_Y + 1], buf[off + OFFSET_Y + 2], buf[off + OFFSET_Y + 3]]),
        w: f32::from_le_bytes([buf[off + OFFSET_W], buf[off + OFFSET_W + 1], buf[off + OFFSET_W + 2], buf[off + OFFSET_W + 3]]),
        h: f32::from_le_bytes([buf[off + OFFSET_H], buf[off + OFFSET_H + 1], buf[off + OFFSET_H + 2], buf[off + OFFSET_H + 3]]),
        rotation: f32::from_le_bytes([buf[off + OFFSET_ROTATION], buf[off + OFFSET_ROTATION + 1], buf[off + OFFSET_ROTATION + 2], buf[off + OFFSET_ROTATION + 3]]),
        opacity: f32::from_le_bytes([buf[off + OFFSET_OPACITY], buf[off + OFFSET_OPACITY + 1], buf[off + OFFSET_OPACITY + 2], buf[off + OFFSET_OPACITY + 3]]),
        fill_rgba: u32::from_le_bytes([buf[off + OFFSET_FILLRGBA], buf[off + OFFSET_FILLRGBA + 1], buf[off + OFFSET_FILLRGBA + 2], buf[off + OFFSET_FILLRGBA + 3]]),
        corner_radius: [
            f32::from_le_bytes([buf[off + OFFSET_CORNERRADIUS], buf[off + OFFSET_CORNERRADIUS + 1], buf[off + OFFSET_CORNERRADIUS + 2], buf[off + OFFSET_CORNERRADIUS + 3]]),
            f32::from_le_bytes([buf[off + OFFSET_CORNERRADIUS + 4], buf[off + OFFSET_CORNERRADIUS + 5], buf[off + OFFSET_CORNERRADIUS + 6], buf[off + OFFSET_CORNERRADIUS + 7]]),
            f32::from_le_bytes([buf[off + OFFSET_CORNERRADIUS + 8], buf[off + OFFSET_CORNERRADIUS + 9], buf[off + OFFSET_CORNERRADIUS + 10], buf[off + OFFSET_CORNERRADIUS + 11]]),
            f32::from_le_bytes([buf[off + OFFSET_CORNERRADIUS + 12], buf[off + OFFSET_CORNERRADIUS + 13], buf[off + OFFSET_CORNERRADIUS + 14], buf[off + OFFSET_CORNERRADIUS + 15]]),
        ],
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn layout_constants() {
        assert_eq!(DELTA_MAGIC_LE, 0x445a4c47);
        assert_eq!(DELTA_VERSION, 1);
        assert_eq!(HEADER_SIZE, 12);
        assert_eq!(RECORD_TAG_SIZE, 4);
        assert_eq!(UPSERT_SIZE, 56);
        assert_eq!(REMOVE_SIZE, 4);
        assert_eq!(OFFSET_X, 12);
        assert_eq!(OFFSET_FILLRGBA, 36);
        assert_eq!(OFFSET_CORNERRADIUS, 40);
        assert_eq!(OP_UPSERT, 1);
        assert_eq!(OP_REMOVE, 2);
        assert_eq!(OP_REORDER, 3);
    }

    #[test]
    fn round_trips_an_upsert_body() {
        // Build a body matching the TS writer, then read it back.
        let mut buf = vec![0u8; UPSERT_SIZE];
        buf[OFFSET_ID..OFFSET_ID + 4].copy_from_slice(&7u32.to_le_bytes());
        buf[OFFSET_PARENT..OFFSET_PARENT + 4].copy_from_slice(&3u32.to_le_bytes());
        buf[OFFSET_KIND] = KIND_FRAME;
        buf[OFFSET_FLAGS] = UPSERT_FLAG_VISIBLE;
        buf[OFFSET_X..OFFSET_X + 4].copy_from_slice(&1.5f32.to_le_bytes());
        buf[OFFSET_Y..OFFSET_Y + 4].copy_from_slice(&2.5f32.to_le_bytes());
        buf[OFFSET_W..OFFSET_W + 4].copy_from_slice(&10.0f32.to_le_bytes());
        buf[OFFSET_H..OFFSET_H + 4].copy_from_slice(&20.0f32.to_le_bytes());
        buf[OFFSET_ROTATION..OFFSET_ROTATION + 4].copy_from_slice(&0.0f32.to_le_bytes());
        buf[OFFSET_OPACITY..OFFSET_OPACITY + 4].copy_from_slice(&1.0f32.to_le_bytes());
        buf[OFFSET_FILLRGBA..OFFSET_FILLRGBA + 4]
            .copy_from_slice(&0xff00ff00u32.to_le_bytes());
        for (i, v) in [4.0f32, 5.0, 6.0, 7.0].iter().enumerate() {
            let b = OFFSET_CORNERRADIUS + i * 4;
            buf[b..b + 4].copy_from_slice(&v.to_le_bytes());
        }

        let rec = read_upsert(&buf, 0);
        assert_eq!(rec.id, 7);
        assert_eq!(rec.parent, 3);
        assert_eq!(rec.kind, KIND_FRAME);
        assert_eq!(rec.flags, UPSERT_FLAG_VISIBLE);
        assert_eq!(rec.x, 1.5);
        assert_eq!(rec.y, 2.5);
        assert_eq!(rec.w, 10.0);
        assert_eq!(rec.h, 20.0);
        assert_eq!(rec.rotation, 0.0);
        assert_eq!(rec.opacity, 1.0);
        assert_eq!(rec.fill_rgba, 0xff00ff00);
        assert_eq!(rec.corner_radius, [4.0, 5.0, 6.0, 7.0]);
    }
}
