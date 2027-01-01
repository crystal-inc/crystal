//! Flat geometry and byte-count records at the native export boundary.

#[derive(Clone, Copy, Default)]
#[repr(C)]
pub(crate) struct ExportSize {
    pub width: i32,
    pub height: i32,
}

impl From<ExportSize> for (i32, i32) {
    fn from(size: ExportSize) -> Self {
        (size.width, size.height)
    }
}

#[derive(Clone, Copy)]
#[repr(C)]
pub(crate) struct ExportRect {
    pub x: f32,
    pub y: f32,
    pub w: f32,
    pub h: f32,
}

impl From<(f32, f32, f32, f32)> for ExportRect {
    fn from((x, y, w, h): (f32, f32, f32, f32)) -> Self {
        Self { x, y, w, h }
    }
}

impl From<ExportRect> for (f32, f32, f32, f32) {
    fn from(rect: ExportRect) -> Self {
        (rect.x, rect.y, rect.w, rect.h)
    }
}

#[derive(Default)]
#[repr(C)]
pub(crate) struct ExportBoundsUnion {
    left: f32,
    top: f32,
    right: f32,
    bottom: f32,
    present: bool,
}

#[derive(Default)]
#[repr(C)]
struct ExportByteSize {
    row: u64,
    total: u64,
}

unsafe extern "C" {
    fn crystal_export_request_id(
        cursor: &mut u32,
        occupied: *const u32,
        occupied_len: usize,
    ) -> u32;
    fn crystal_export_queue_position(
        id: u32,
        has_active: bool,
        active: u32,
        queued: *const u32,
        queued_len: usize,
    ) -> u64;
    fn crystal_export_phase_next(phase: u8, done: u8) -> u8;
    fn crystal_export_reserve_bytes(remaining: &mut u64, bytes: u64) -> bool;
    fn crystal_export_release_bytes(remaining: u64, bytes: u64, limit: u64) -> u64;
    fn crystal_export_pdf_vector_charge(
        total: &mut u64,
        units: u64,
        overhead: u64,
        unit_bytes: u64,
    ) -> bool;
    fn crystal_export_device_size(
        w: f32,
        h: f32,
        scale: f32,
        cap: i32,
        out: &mut ExportSize,
    ) -> bool;
    fn crystal_export_readback_size(width: i32, height: i32, out: &mut ExportByteSize) -> bool;
    fn crystal_export_accumulate_bounds(
        union: &mut ExportBoundsUnion,
        rect: &ExportRect,
        strict: bool,
    ) -> bool;
    fn crystal_export_union_bounds(union: &ExportBoundsUnion) -> ExportRect;
}

impl ExportBoundsUnion {
    pub(crate) fn add(&mut self, rect: ExportRect, strict: bool) -> bool {
        crate::blood::checked(|| unsafe { crystal_export_accumulate_bounds(self, &rect, strict) })
    }

    pub(crate) fn bounds(&self) -> Option<(f32, f32, f32, f32)> {
        self.present
            .then(|| crate::blood::checked(|| unsafe { crystal_export_union_bounds(self) }).into())
    }
}

pub(crate) fn device_size(w: f32, h: f32, scale: f32, cap: i32) -> Option<(i32, i32)> {
    let mut size = ExportSize::default();
    crate::blood::checked(|| unsafe { crystal_export_device_size(w, h, scale, cap, &mut size) })
        .then_some(size.into())
}

pub(crate) fn readback_size(width: i32, height: i32) -> Option<(usize, usize)> {
    let mut size = ExportByteSize::default();
    crate::blood::checked(|| unsafe { crystal_export_readback_size(width, height, &mut size) })
        .then_some((size.row as usize, size.total as usize))
}

pub(crate) enum QueuePosition {
    Active,
    Queued(usize),
    Absent,
}

pub(crate) fn request_id(cursor: &mut u32, occupied: &[u32]) -> u32 {
    crate::blood::checked(|| unsafe {
        crystal_export_request_id(cursor, occupied.as_ptr(), occupied.len())
    })
}

pub(crate) fn queue_position(
    id: u32,
    active: Option<u32>,
    queued: impl Iterator<Item = u32>,
) -> QueuePosition {
    let ids: Vec<_> = queued.collect();
    match crate::blood::checked(|| unsafe {
        crystal_export_queue_position(
            id,
            active.is_some(),
            active.unwrap_or_default(),
            ids.as_ptr(),
            ids.len(),
        )
    }) {
        0 => QueuePosition::Absent,
        1 => QueuePosition::Active,
        index => QueuePosition::Queued(index as usize - 2),
    }
}

pub(crate) fn advance_phase(phase: u8, done: u8) -> usize {
    crate::blood::checked(|| unsafe { crystal_export_phase_next(phase, done) }) as usize
}

pub(crate) fn reserve_bytes(remaining: &mut u64, bytes: u64) -> bool {
    crate::blood::checked(|| unsafe { crystal_export_reserve_bytes(remaining, bytes) })
}

pub(crate) fn release_bytes(remaining: u64, bytes: u64, limit: u64) -> u64 {
    crate::blood::checked(|| unsafe { crystal_export_release_bytes(remaining, bytes, limit) })
}

pub(crate) fn pdf_vector_charge(
    total: usize,
    units: usize,
    overhead: usize,
    unit_bytes: usize,
) -> Option<usize> {
    let mut total = total as u64;
    crate::blood::checked(|| unsafe {
        crystal_export_pdf_vector_charge(
            &mut total,
            units as u64,
            overhead as u64,
            unit_bytes as u64,
        )
    })
    .then_some(total as usize)
}
