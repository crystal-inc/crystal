use core::str;
use std::path::Path;
use std::path::PathBuf;

use block2::Block;
use objc2::rc::Retained;
use objc2::{msg_send, ClassType, MainThreadMarker};
use objc2_app_kit::{NSModalResponse, NSOpenPanel, NSSavePanel, NSWindow, NSWindowLevel};
use objc2_foundation::{NSArray, NSString, NSURL};
use raw_window_handle::RawWindowHandle;

use super::super::{
    modal_future::{AsModal, InnerModal},
    utils::{FocusManager, PolicyManager},
};
use crate::backend::macos::utils::window_from_raw_window_handle;
use crate::FileDialog;

extern "C" {
    pub fn CGShieldingWindowLevel() -> i32;
}

pub struct Panel {
    // Either `NSSavePanel` or the subclass `NSOpenPanel`
    pub(crate) panel: Retained<NSSavePanel>,
    parent: Option<Retained<NSWindow>>,
    _focus_manager: FocusManager,
    _policy_manager: PolicyManager,
}

impl AsModal for Panel {
    fn inner_modal(&self) -> &(impl InnerModal + 'static) {
        &*self.panel
    }
}

impl InnerModal for NSSavePanel {
    fn begin_modal(&self, window: &NSWindow, handler: &Block<dyn Fn(NSModalResponse)>) {
        self.beginSheetModalForWindow_completionHandler(window, handler)
    }

    fn run_modal(&self) -> NSModalResponse {
        self.runModal()
    }
}

impl Panel {
    fn as_open_panel(&self) -> Option<&NSOpenPanel> {
        self.panel.downcast_ref::<NSOpenPanel>()
    }

    pub fn new(panel: Retained<NSSavePanel>, parent: Option<&RawWindowHandle>) -> Self {
        let _policy_manager = PolicyManager::new(MainThreadMarker::from(&*panel));

        let _focus_manager = FocusManager::new(MainThreadMarker::from(&*panel));

        panel.setLevel(unsafe { CGShieldingWindowLevel() } as NSWindowLevel);
        Self {
            panel,
            parent: parent.map(window_from_raw_window_handle),
            _focus_manager,
            _policy_manager,
        }
    }

    pub fn run_modal(&self) -> NSModalResponse {
        if let Some(parent) = self.parent.clone() {
            let completion = block2::StackBlock::new(|_: isize| {});

            self.panel
                .beginSheetModalForWindow_completionHandler(&parent, &completion)
        }

        self.panel.runModal()
    }

    pub fn get_result(&self) -> PathBuf {
        let url = self.panel.URL().unwrap();
        url.path().unwrap().to_string().into()
    }

    pub fn get_results(&self) -> Vec<PathBuf> {
        let urls = self.as_open_panel().unwrap().URLs();

        let mut res = Vec::new();
        for url in urls {
            res.push(url.path().unwrap().to_string().into());
        }

        res
    }
}

trait PanelExt {
    fn panel(&self) -> &NSSavePanel;

    fn set_can_create_directories(&self, can: bool) {
        self.panel().setCanCreateDirectories(can)
    }

    fn add_filters(&self, opt: &FileDialog) {
        let mut exts: Vec<String> = Vec::new();

        for filter in opt.filters.iter() {
            exts.append(&mut filter.extensions.to_vec());
        }

        let f_raw: Vec<_> = exts.iter().map(|ext| NSString::from_str(ext)).collect();
        let array = NSArray::from_retained_slice(&f_raw);

        #[allow(deprecated)]
        self.panel().setAllowedFileTypes(Some(&array));
    }

    fn set_path(&self, path: &Path, file_name: Option<&str>) {
        // if file_name is some, and path is a dir
        let path = if let (Some(name), true) = (file_name, path.is_dir()) {
            let mut path = path.to_owned();
            // add a name to the end of path
            path.push(name);
            path
        } else {
            path.to_owned()
        };

        if let Some(path) = path.to_str() {
            let url = NSURL::fileURLWithPath_isDirectory(&NSString::from_str(path), true);
            self.panel().setDirectoryURL(Some(&url));
        }
    }

    fn set_file_name(&self, file_name: &str) {
        self.panel()
            .setNameFieldStringValue(&NSString::from_str(file_name))
    }

    fn set_title(&self, title: &str) {
        self.panel().setMessage(Some(&NSString::from_str(title)))
    }
}

impl PanelExt for Retained<NSSavePanel> {
    fn panel(&self) -> &NSSavePanel {
        &self
    }
}

impl PanelExt for Retained<NSOpenPanel> {
    fn panel(&self) -> &NSSavePanel {
        &self
    }
}

// The typed AppKit binding assumes a non-null result, but the remote panel
// service can fail and return nil. Keep that failure optional before configuring it.
fn open_panel(_mtm: MainThreadMarker) -> Option<Retained<NSOpenPanel>> {
    // SAFETY: Same factory and ownership as NSOpenPanel::openPanel, allowing nil.
    let panel: Option<Retained<NSOpenPanel>> =
        unsafe { msg_send![NSOpenPanel::class(), openPanel] };
    if panel.is_none() {
        eprintln!("rfd: AppKit returned no open panel");
    }
    panel
}

impl Panel {
    pub fn build_pick_file(opt: &FileDialog, mtm: MainThreadMarker) -> Option<Self> {
        let panel = open_panel(mtm)?;

        if !opt.filters.is_empty() {
            panel.add_filters(opt);
        }

        if let Some(path) = &opt.starting_directory {
            panel.set_path(path, opt.file_name.as_deref());
        }

        if let Some(file_name) = &opt.file_name {
            panel.set_file_name(file_name);
        }

        if let Some(title) = &opt.title {
            panel.set_title(title);
        }

        if let Some(can) = opt.can_create_directories {
            panel.set_can_create_directories(can);
        }

        panel.setCanChooseDirectories(false);
        panel.setCanChooseFiles(true);

        Some(Self::new(Retained::into_super(panel), opt.parent.as_ref()))
    }

    pub fn build_save_file(opt: &FileDialog, _mtm: MainThreadMarker) -> Option<Self> {
        // SAFETY: Same factory and ownership as NSSavePanel::savePanel, allowing nil.
        let panel: Option<Retained<NSSavePanel>> =
            unsafe { msg_send![NSSavePanel::class(), savePanel] };
        if panel.is_none() {
            eprintln!("rfd: AppKit returned no save panel");
        }
        let panel = panel?;

        if !opt.filters.is_empty() {
            panel.add_filters(opt);
        }

        if let Some(path) = &opt.starting_directory {
            panel.set_path(path, opt.file_name.as_deref());
        }

        if let Some(file_name) = &opt.file_name {
            panel.set_file_name(file_name);
        }

        if let Some(title) = &opt.title {
            panel.set_title(title);
        }

        if let Some(can) = opt.can_create_directories {
            panel.set_can_create_directories(can);
        }

        Some(Self::new(panel, opt.parent.as_ref()))
    }

    pub fn build_pick_folder(opt: &FileDialog, mtm: MainThreadMarker) -> Option<Self> {
        let panel = open_panel(mtm)?;

        if let Some(path) = &opt.starting_directory {
            panel.set_path(path, opt.file_name.as_deref());
        }

        if let Some(title) = &opt.title {
            panel.set_title(title);
        }

        let can = opt.can_create_directories.unwrap_or(true);
        panel.set_can_create_directories(can);

        panel.setCanChooseDirectories(true);
        panel.setCanChooseFiles(false);

        Some(Self::new(Retained::into_super(panel), opt.parent.as_ref()))
    }

    pub fn build_pick_folders(opt: &FileDialog, mtm: MainThreadMarker) -> Option<Self> {
        let panel = open_panel(mtm)?;

        if let Some(path) = &opt.starting_directory {
            panel.set_path(path, opt.file_name.as_deref());
        }

        if let Some(title) = &opt.title {
            panel.set_title(title);
        }

        let can = opt.can_create_directories.unwrap_or(true);
        panel.set_can_create_directories(can);

        panel.setCanChooseDirectories(true);
        panel.setCanChooseFiles(false);
        panel.setAllowsMultipleSelection(true);

        Some(Self::new(Retained::into_super(panel), opt.parent.as_ref()))
    }

    pub fn build_pick_files(opt: &FileDialog, mtm: MainThreadMarker) -> Option<Self> {
        let panel = open_panel(mtm)?;

        if !opt.filters.is_empty() {
            panel.add_filters(opt);
        }

        if let Some(path) = &opt.starting_directory {
            panel.set_path(path, opt.file_name.as_deref());
        }

        if let Some(title) = &opt.title {
            panel.set_title(title);
        }

        if let Some(can) = opt.can_create_directories {
            panel.set_can_create_directories(can);
        }

        panel.setCanChooseDirectories(false);
        panel.setCanChooseFiles(true);
        panel.setAllowsMultipleSelection(true);

        Some(Self::new(Retained::into_super(panel), opt.parent.as_ref()))
    }
}
