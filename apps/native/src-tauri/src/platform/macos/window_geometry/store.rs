use super::model::{Rect, SavedWindow, Screen};
use atomic_write_file::AtomicWriteFile;
use std::{
    fs,
    io::{self, Read},
    path::PathBuf,
};

const MAX_SETTINGS_BYTES: u64 = 8192;

pub(super) enum Sample {
    Normal(Screen, Rect),
    Maximized,
    Ignore,
}

pub(super) struct Preferences {
    path: Option<PathBuf>,
    current: Option<SavedWindow>,
    persisted: Option<SavedWindow>,
}

impl Preferences {
    pub fn load(path: Option<PathBuf>) -> Self {
        let current = path.as_ref().and_then(|path| {
            let result = (|| -> io::Result<Option<SavedWindow>> {
                let file = match fs::File::open(path) {
                    Ok(file) => file,
                    Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(None),
                    Err(error) => return Err(error),
                };
                let mut bytes = Vec::new();
                file.take(MAX_SETTINGS_BYTES + 1).read_to_end(&mut bytes)?;
                if bytes.len() as u64 > MAX_SETTINGS_BYTES {
                    return Err(io::Error::other("window settings exceed size limit"));
                }
                let saved: SavedWindow = serde_json::from_slice(&bytes)?;
                Ok(saved.valid().then_some(saved))
            })();
            match result {
                Ok(saved) => saved,
                Err(error) => {
                    eprintln!("[crystal-native] window settings unavailable: {error}");
                    None
                }
            }
        });
        Self {
            path,
            persisted: current.clone(),
            current,
        }
    }

    pub fn current(&self) -> Option<&SavedWindow> {
        self.current.as_ref()
    }

    pub fn observe(&mut self, sample: Sample) {
        match sample {
            Sample::Normal(screen, bounds) if bounds.valid() => {
                self.current = Some(SavedWindow::capture(&screen, bounds));
            }
            Sample::Maximized => {
                if let Some(saved) = &mut self.current {
                    saved.maximized = true;
                }
            }
            _ => {}
        }
    }

    pub fn save(&mut self) -> io::Result<()> {
        if self.current == self.persisted {
            return Ok(());
        }
        let (Some(path), Some(saved)) = (&self.path, &self.current) else {
            return Ok(());
        };
        if let Some(parent) = path.parent() {
            fs::create_dir_all(parent)?;
        }
        let mut file = AtomicWriteFile::open(path)?;
        serde_json::to_writer(&mut file, saved)?;
        file.commit()?;
        self.persisted = self.current.clone();
        Ok(())
    }
}
