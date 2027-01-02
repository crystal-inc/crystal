use super::{scene, EditorNode};
use render_core::native_api::RenderHost;
use serde::Deserialize;
use std::{
    collections::HashMap,
    ffi::CString,
    fs,
    path::{Path, PathBuf},
};

#[derive(Deserialize)]
struct Manifest {
    scene: String,
    names: String,
    images: Vec<Image>,
    fonts: Vec<Font>,
    background: Background,
}
#[derive(Deserialize)]
struct Image {
    id: u32,
    file: String,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Font {
    family_id: u32,
    face_id: u32,
    weight: u32,
    style: u8,
    flags: u8,
    file: String,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Background {
    color: u32,
    dot_color: u32,
    pattern: u32,
}

pub struct Document {
    pub nodes: Vec<EditorNode>,
    pub bytes: Vec<u8>,
    pub demo: bool,
    pub modern: bool,
    pub names: HashMap<u32, CString>,
    background: Background,
    images: Vec<(u32, Vec<u8>)>,
    fonts: Vec<(Font, Vec<u8>)>,
}

fn read(path: &Path) -> Result<Vec<u8>, String> {
    fs::read(path).map_err(|e| format!("{}: {e}", path.display()))
}

impl Document {
    pub fn load(path: Option<PathBuf>) -> Result<Self, String> {
        let demo = path.is_none();
        let mut names = HashMap::new();
        let mut images = Vec::new();
        let mut fonts = Vec::new();
        let mut modern = false;
        let mut background = Background {
            color: 0xe9ebee,
            dot_color: 0xcdd1d6,
            pattern: 1,
        };
        let bytes = if let Some(path) = path {
            if let Some(base) = path
                .file_name()
                .and_then(|n| n.to_str())
                .and_then(|s| s.strip_suffix(".delta.bin"))
            {
                let root = path.parent().unwrap();
                let file = root.join(format!("{base}.manifest.json"));
                if file.exists() {
                    let manifest: Manifest =
                        serde_json::from_slice(&read(&file)?).map_err(|e| e.to_string())?;
                    modern = matches!(manifest.scene.as_str(), "modern-100k" | "modern-10k");
                    background = manifest.background;
                    let sibling = |file: &str| -> Result<Vec<u8>, String> {
                        if Path::new(file).file_name().and_then(|s| s.to_str()) != Some(file) {
                            return Err("resource must be a sibling file".into());
                        }
                        read(&root.join(file))
                    };
                    let entries =
                        String::from_utf8(sibling(&manifest.names)?).map_err(|e| e.to_string())?;
                    for line in entries.lines() {
                        let (key, label) =
                            line.split_once('\t').ok_or("invalid layer name record")?;
                        names.insert(
                            key.parse().map_err(|_| "invalid layer id")?,
                            CString::new(label).map_err(|_| "invalid layer name")?,
                        );
                    }
                    for img in manifest.images {
                        images.push((img.id, sibling(&img.file)?));
                    }
                    for font in manifest.fonts {
                        let b = sibling(&font.file)?;
                        fonts.push((font, b));
                    }
                }
            }
            read(&path)?
        } else {
            for weight in [400, 700] {
                fonts.push((
                    Font {
                        family_id: scene::DEMO_FONT_ID,
                        face_id: scene::DEMO_FONT_ID,
                        weight,
                        style: 0,
                        flags: 0,
                        file: String::new(),
                    },
                    scene::DEMO_FONT_BYTES.to_vec(),
                ));
            }
            scene::demo()
        };
        let nodes = scene::decode(&bytes)?;
        if nodes.is_empty() {
            return Err("no visible nodes in document".into());
        }
        Ok(Self {
            nodes,
            bytes,
            modern,
            demo,
            names,
            background,
            images,
            fonts,
        })
    }
    pub fn register(&mut self, host: &RenderHost) {
        for (id, bytes) in self.images.drain(..) {
            host.register_asset(id, bytes).expect("image registration");
        }
        for (font, bytes) in self.fonts.drain(..) {
            host.register_font(
                font.family_id,
                font.face_id,
                bytes,
                font.weight,
                font.style,
                font.flags,
            )
            .expect("font registration");
        }
        let bg = &self.background;
        host.set_background(bg.color, bg.dot_color, bg.pattern)
            .expect("background");
    }
}
