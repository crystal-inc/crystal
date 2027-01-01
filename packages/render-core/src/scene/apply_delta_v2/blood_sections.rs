// Convert validated native Blood records into the renderer's owned scene data.
use super::error::DeltaError;
use super::reader::Cursor;
use super::sections::finish_path;
use crate::scene::paint_data::{
    EndpointKind, FillRule, ImageFit, ImageRef, PathData, PathVertex, PointsData, SubPath,
    VertexType,
};

#[derive(Default)]
#[repr(C)]
struct WireList {
    count: u32,
    header_len: u32,
    first: u8,
    second: u8,
}

#[derive(Clone, Copy, Default)]
#[repr(C)]
struct WirePoint {
    x: f32,
    y: f32,
}

#[derive(Clone, Copy, Default)]
#[repr(C)]
struct WireVertex {
    x: f32,
    y: f32,
    in_x: f32,
    in_y: f32,
    out_x: f32,
    out_y: f32,
    kind: u8,
    has_in: bool,
    has_out: bool,
}

#[derive(Default)]
#[repr(C)]
pub(super) struct WireImage {
    asset_id: u32,
    byte_len: u32,
    fit: u8,
    has_adjust: bool,
    has_crop: bool,
    has_tile: bool,
    pixelated: bool,
    adjust: [f32; 7],
    crop: [f32; 6],
    tile: f32,
}

unsafe extern "C" {
    fn crystal_scene_u32_values(bytes: *const u8, len: usize, out: *mut u32, count: usize);
    fn crystal_scene_points_header(bytes: *const u8, len: usize, out: *mut WireList) -> u32;
    fn crystal_scene_path_header(bytes: *const u8, len: usize, out: *mut WireList) -> u32;
    fn crystal_scene_subpath_header(bytes: *const u8, len: usize, out: *mut WireList) -> u32;
    fn crystal_scene_points(bytes: *const u8, len: usize, out: *mut WirePoint, points: usize);
    fn crystal_scene_path_vertices(
        bytes: *const u8,
        len: usize,
        count: u32,
        out: *mut WireVertex,
        capacity: usize,
    ) -> u32;
    fn crystal_scene_image(bytes: *const u8, len: usize, out: *mut WireImage) -> u32;
}

pub(super) fn u32_values(bytes: &[u8], count: usize) -> Vec<u32> {
    let mut ids = vec![0; count];
    // SAFETY: the decoder validated the word list and ids is a disjoint
    // output of the declared length.
    crate::blood::checked(|| unsafe {
        crystal_scene_u32_values(bytes.as_ptr(), bytes.len(), ids.as_mut_ptr(), ids.len())
    });
    ids
}

pub(super) fn read_record<T: Default>(
    cursor: &Cursor,
    decode: unsafe extern "C" fn(*const u8, usize, *mut T) -> u32,
) -> Result<T, DeltaError> {
    let bytes = &cursor.buf[cursor.pos..cursor.end];
    let mut record = T::default();
    // SAFETY: the decoder receives the remaining record bytes and an
    // initialized, disjoint output of the type declared in its C header.
    let status =
        crate::blood::checked(|| unsafe { decode(bytes.as_ptr(), bytes.len(), &mut record) });
    DeltaError::from_blood_status(status)?;
    Ok(record)
}

fn read_list(
    cursor: &mut Cursor,
    decode: unsafe extern "C" fn(*const u8, usize, *mut WireList) -> u32,
) -> Result<WireList, DeltaError> {
    let list = read_record(cursor, decode)?;
    cursor.skip(list.header_len as usize)?;
    Ok(list)
}

pub(super) fn parse_points(cursor: &mut Cursor) -> Result<PointsData, DeltaError> {
    let header = read_list(cursor, crystal_scene_points_header)?;
    let count = header.count as usize;
    let bytes = cursor.take(count * 8)?;
    let mut points = vec![WirePoint::default(); count];
    // SAFETY: the header guaranteed count complete records; the output is a
    // disjoint slice of count initialized point records.
    crate::blood::checked(|| unsafe {
        crystal_scene_points(
            bytes.as_ptr(),
            bytes.len(),
            points.as_mut_ptr(),
            points.len(),
        )
    });
    Ok(PointsData {
        start_endpoint: EndpointKind::from_byte(header.first).expect("validated start endpoint"),
        end_endpoint: EndpointKind::from_byte(header.second).expect("validated end endpoint"),
        points: points.into_iter().map(|point| (point.x, point.y)).collect(),
    })
}

pub(super) fn parse_path(cursor: &mut Cursor) -> Result<PathData, DeltaError> {
    let header = read_list(cursor, crystal_scene_path_header)?;
    let fill_rule = FillRule::from_byte(header.first).expect("validated fill rule");
    let mut sub_paths = Vec::with_capacity((header.count as usize).min(cursor.remaining() / 4));
    for _ in 0..header.count {
        let subpath = read_list(cursor, crystal_scene_subpath_header)?;
        let bytes = &cursor.buf[cursor.pos..cursor.end];
        let count = subpath.count as usize;
        let mut vertices = vec![WireVertex::default(); count.min(bytes.len() / 28)];
        // SAFETY: the initialized output has a slot for each complete vertex.
        // Blood inspects a trailing partial record for a precise wire error,
        // and writes only the complete records.
        let status = crate::blood::checked(|| unsafe {
            crystal_scene_path_vertices(
                bytes.as_ptr(),
                bytes.len(),
                subpath.count,
                vertices.as_mut_ptr(),
                vertices.len(),
            )
        });
        DeltaError::from_blood_status(status)?;
        cursor.skip(count * 28)?;
        sub_paths.push(SubPath::new(
            subpath.first != 0,
            vertices
                .into_iter()
                .map(|vertex| PathVertex {
                    x: vertex.x,
                    y: vertex.y,
                    handle_in: vertex.has_in.then_some((vertex.in_x, vertex.in_y)),
                    handle_out: vertex.has_out.then_some((vertex.out_x, vertex.out_y)),
                    vertex_type: VertexType::from_byte(vertex.kind).expect("validated vertex kind"),
                })
                .collect(),
        ));
    }
    Ok(finish_path(fill_rule, sub_paths))
}

impl From<WireImage> for ImageRef {
    fn from(image: WireImage) -> Self {
        Self {
            asset_id: image.asset_id,
            fit: ImageFit::from_byte(image.fit).expect("validated image fit"),
            adjust: image.has_adjust.then_some(image.adjust),
            crop: image.has_crop.then_some(image.crop),
            tile_scale: image.has_tile.then_some(image.tile),
            pixelated: image.pixelated,
        }
    }
}

pub(super) fn parse_image(cursor: &mut Cursor) -> Result<ImageRef, DeltaError> {
    let image = read_record(cursor, crystal_scene_image)?;
    cursor.skip(image.byte_len as usize)?;
    Ok(image.into())
}
