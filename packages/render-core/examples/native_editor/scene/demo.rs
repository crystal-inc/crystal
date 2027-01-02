use render_core::delta::generated_layout_v2::{
    CORE_FLAG_CLIP_CONTENT, KIND_ELLIPSE, KIND_FRAME, KIND_RECT, KIND_TEXT, SECTION_BIT_FILLS,
    SECTION_BIT_TEXT, TEXT_ALIGN_RIGHT, TEXT_CONTAINER_HEADER_SIZE, TEXT_PARAGRAPH_HEADER_SIZE,
    TEXT_PARAGRAPH_OFFSET_TEXTALIGN, TEXT_SPAN_OFFSET_FONTWEIGHT, TEXT_SPAN_OFFSET_LETTERSPACING,
};
use render_core::testing::delta::{
    delta, solid_fills, solid_text_section, upsert_record, CoreSpec,
};

/// Register this family and face at upright weights 400 and 700 for the demo.
pub const DEMO_FONT_ID: u32 = 0x4B46;
pub const DEMO_FONT_BYTES: &[u8] = render_core::testing::export_fixture::FONT_BYTES;

const PAPER: u32 = 0xF2EDE1FF;
const INK: u32 = 0x191925FF;
const PLATE: u32 = 0x222236FF;
const GRID: u32 = 0x39394FFF;
const LAVENDER: u32 = 0xC6C1FDFF;
const VIOLET: u32 = 0x9284E4FF;
const CORAL: u32 = 0xFF714BFF;
const MUTED_LIGHT: u32 = 0xAAA9BFFF;
const MUTED_DARK: u32 = 0x5E5D6EFF;

/// Kinetic Forms, a pair of print studies spanning (0, 0) to (784, 574).
pub fn demo() -> Vec<u8> {
    let mut scene = Document::default();
    mass_poster(&mut scene);
    rhythm_poster(&mut scene);
    delta(true, &scene.records)
}

fn mass_poster(scene: &mut Document) {
    let poster = scene.shape(0, KIND_FRAME, [0.0, 0.0, 424.0, 574.0], PAPER);
    let label = TypeStyle::new(11.0, 700, 1.15, INK);
    let title = TypeStyle::new(83.0, 700, -3.8, INK);
    scene.text(
        poster,
        [26.0, 22.0, 280.0, 18.0],
        "FORM FIELD / DESIGN SERIES",
        label,
    );
    scene.text(poster, [328.0, 22.0, 70.0, 18.0], "01 / 02", label.right());
    scene.rect(poster, [26.0, 49.0, 372.0, 1.0], INK);
    scene.text(poster, [21.0, 55.0, 380.0, 100.0], "Kinetic", title);
    scene.text(poster, [21.0, 126.0, 380.0, 100.0], "Forms", title);
    scene.rect(poster, [332.0, 161.0, 66.0, 1.0], MUTED_DARK);
    scene.text(poster, [314.0, 168.0, 84.0, 17.0], "VOL. 01", label.right());
    scene.text(poster, [314.0, 185.0, 84.0, 17.0], "MASS", label.right());

    let plate = scene.shape(poster, KIND_FRAME, [26.0, 228.0, 372.0, 254.0], PLATE);
    for x in [18.0, 66.0, 114.0, 162.0, 210.0, 258.0, 306.0, 354.0] {
        scene.rect(plate, [x, 17.0, 1.0, 220.0], GRID);
    }
    for y in [17.0, 61.0, 105.0, 149.0, 193.0, 237.0] {
        scene.rect(plate, [18.0, y, 337.0, 1.0], GRID);
    }
    let orbit_center = [147.0, 127.0];
    for (diameter, color) in [
        (202.0, CORAL),
        (180.0, PLATE),
        (160.0, CORAL),
        (137.0, PLATE),
        (116.0, CORAL),
        (93.0, PLATE),
        (71.0, CORAL),
        (47.0, PLATE),
    ] {
        scene.disc(plate, orbit_center, diameter, color);
    }
    scene.rect(plate, [147.0, 126.5, 151.0, 1.0], LAVENDER);
    scene.disc(plate, orbit_center, 8.0, PAPER);
    scene.disc(plate, [298.0, 127.0], 24.0, LAVENDER);
    scene.disc(plate, [327.0, 83.0], 8.0, CORAL);
    let diagram_label = TypeStyle::new(10.0, 700, 0.9, LAVENDER);
    scene.text(
        plate,
        [266.0, 28.0, 72.0, 15.0],
        "PHASE 01",
        diagram_label.right(),
    );
    scene.text(
        plate,
        [280.0, 205.0, 58.0, 15.0],
        "0—360°",
        diagram_label.right(),
    );

    scene.rect(poster, [26.0, 503.0, 372.0, 1.0], INK);
    scene.text(
        poster,
        [26.0, 515.0, 372.0, 16.0],
        "FIG. A / CONCENTRIC MASS",
        label,
    );
    let caption = TypeStyle::new(15.0, 400, -0.15, MUTED_DARK);
    scene.text(
        poster,
        [26.0, 535.0, 372.0, 22.0],
        "One center, eight rings, a shifting field.",
        caption,
    );
}

fn rhythm_poster(scene: &mut Document) {
    let poster = scene.shape(0, KIND_FRAME, [450.0, 0.0, 334.0, 574.0], INK);
    let label = TypeStyle::new(11.0, 700, 1.15, PAPER);
    scene.text(
        poster,
        [24.0, 22.0, 216.0, 18.0],
        "FORM FIELD / DESIGN SERIES",
        label,
    );
    scene.text(poster, [240.0, 22.0, 70.0, 18.0], "02 / 02", label.right());
    scene.rect(poster, [24.0, 49.0, 286.0, 1.0], MUTED_LIGHT);

    let title = TypeStyle::new(77.0, 700, -3.6, PAPER);
    scene.text(poster, [20.0, 55.0, 290.0, 94.0], "Orbit", title);
    scene.text(
        poster,
        [20.0, 123.0, 290.0, 94.0],
        "study",
        TypeStyle {
            color: LAVENDER,
            ..title
        },
    );
    scene.disc(poster, [299.0, 81.0], 22.0, CORAL);
    scene.disc(poster, [299.0, 81.0], 8.0, INK);

    let plate = scene.shape(poster, KIND_FRAME, [24.0, 228.0, 286.0, 254.0], LAVENDER);
    let axis = 0x9E95E1FF;
    for x in [18.0, 80.0, 143.0, 205.0, 267.0] {
        scene.rect(plate, [x, 15.0, 1.0, 224.0], axis);
    }
    scene.rect(plate, [18.0, 127.0, 250.0, 1.0], axis);
    let lengths = [
        51.0, 80.0, 128.0, 174.0, 210.0, 232.0, 230.0, 210.0, 167.0, 119.0, 84.0, 51.0,
    ];
    for (i, width) in lengths.into_iter().enumerate() {
        let y = 31.0 + i as f32 * 17.0;
        let center_x = 144.0 + (i as f32 - 5.5) * 4.0;
        let color = match i {
            4 | 5 => INK,
            6 => CORAL,
            0 | 1 | 10 | 11 => VIOLET,
            _ => PLATE,
        };
        scene.rounded_rect(plate, [center_x - width * 0.5, y, width, 9.0], 4.5, color);
    }
    scene.disc(plate, [42.0, 51.0], 8.0, INK);
    scene.disc(plate, [244.0, 211.0], 14.0, CORAL);

    scene.rect(poster, [24.0, 503.0, 286.0, 1.0], MUTED_LIGHT);
    scene.text(
        poster,
        [24.0, 515.0, 286.0, 16.0],
        "FIG. B / INTERVAL AND DRIFT",
        label,
    );
    let caption = TypeStyle::new(15.0, 400, -0.15, MUTED_LIGHT);
    scene.text(
        poster,
        [24.0, 535.0, 286.0, 22.0],
        "Twelve intervals across one orbit.",
        caption,
    );
}

#[derive(Clone, Copy)]
struct TypeStyle {
    size: f32,
    weight: i32,
    tracking: f32,
    color: u32,
    align_right: bool,
}

impl TypeStyle {
    fn new(size: f32, weight: i32, tracking: f32, color: u32) -> Self {
        Self {
            size,
            weight,
            tracking,
            color,
            align_right: false,
        }
    }

    fn right(self) -> Self {
        Self {
            align_right: true,
            ..self
        }
    }
}

#[derive(Default)]
struct Document {
    records: Vec<Vec<u8>>,
}

impl Document {
    fn push(
        &mut self,
        parent: u32,
        kind: u8,
        rect: [f32; 4],
        mask: u16,
        section: &[u8],
        radius: f32,
    ) -> u32 {
        let id = self.records.len() as u32 + 1;
        let [x, y, w, h] = rect;
        let mut core = CoreSpec::boxed(id, parent, kind, x, y, w, h, mask);
        core.corner_radius = [radius; 4];
        if kind == KIND_FRAME {
            core.flags |= CORE_FLAG_CLIP_CONTENT;
        }
        self.records.push(upsert_record(&core, section));
        id
    }

    fn shape(&mut self, parent: u32, kind: u8, rect: [f32; 4], color: u32) -> u32 {
        self.push(
            parent,
            kind,
            rect,
            SECTION_BIT_FILLS,
            &solid_fills(color),
            0.0,
        )
    }

    fn rect(&mut self, parent: u32, rect: [f32; 4], color: u32) {
        self.shape(parent, KIND_RECT, rect, color);
    }

    fn rounded_rect(&mut self, parent: u32, rect: [f32; 4], radius: f32, color: u32) {
        self.push(
            parent,
            KIND_RECT,
            rect,
            SECTION_BIT_FILLS,
            &solid_fills(color),
            radius,
        );
    }

    fn disc(&mut self, parent: u32, center: [f32; 2], diameter: f32, color: u32) {
        let r = diameter * 0.5;
        let [x, y] = center;
        self.shape(
            parent,
            KIND_ELLIPSE,
            [x - r, y - r, diameter, diameter],
            color,
        );
    }

    fn text(&mut self, parent: u32, rect: [f32; 4], text: &str, style: TypeStyle) {
        let mut section = solid_text_section(text, DEMO_FONT_ID, style.size, style.color, 1);
        if style.align_right {
            section[TEXT_CONTAINER_HEADER_SIZE + TEXT_PARAGRAPH_OFFSET_TEXTALIGN] =
                TEXT_ALIGN_RIGHT;
        }
        let span = TEXT_CONTAINER_HEADER_SIZE + TEXT_PARAGRAPH_HEADER_SIZE;
        let weight = span + TEXT_SPAN_OFFSET_FONTWEIGHT;
        section[weight..weight + 4].copy_from_slice(&style.weight.to_le_bytes());
        let tracking = span + TEXT_SPAN_OFFSET_LETTERSPACING;
        section[tracking..tracking + 4].copy_from_slice(&style.tracking.to_le_bytes());
        self.push(parent, KIND_TEXT, rect, SECTION_BIT_TEXT, &section, 0.0);
    }
}
