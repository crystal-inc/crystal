use crystal_native_lib::local_library::{LibraryIdentity, LibraryStore};
use std::{
    io::{BufRead, Write},
    path::Path,
    process::{Command, Stdio},
    sync::mpsc,
    time::Duration,
};
pub fn child_entry() {
    let Some(root) = std::env::var_os("CRYSTAL_LIBRARY_TEST_ROOT") else {
        return;
    };
    let mode = std::env::var("CRYSTAL_LIBRARY_TEST_MODE").unwrap();
    let barrier = std::env::var("CRYSTAL_LIBRARY_TEST_BARRIER").unwrap();
    let identity = LibraryIdentity::new("library-one", "account-one").unwrap();
    let mut store = LibraryStore::open(Path::new(&root), identity.clone()).unwrap();
    store.test_install_hook(move |point, _path| {
        if point == barrier {
            println!("CRYSTAL_LIBRARY_TEST_BARRIER");
            std::io::stdout().flush().unwrap();
            let mut line = String::new();
            std::io::stdin().read_line(&mut line).unwrap();
        }
    });
    match mode.as_str() {
        "append" => {
            store
                .append(&identity, "document-one", "child-operation", &[9])
                .unwrap();
        }
        "checkpoint" => {
            store
                .checkpoint(&identity, "document-one", "1", &[10])
                .unwrap();
        }
        "backup" => {
            store
                .append(
                    &identity,
                    "document-one",
                    "child-operation",
                    &vec![9; 2 * 1024 * 1024],
                )
                .unwrap();
            store.backup(&identity, 2 * 86_400_000).unwrap();
        }
        _ => panic!("unknown child mode"),
    }
}
pub fn terminate_at(root: &Path, mode: &str, barrier: &str) {
    let mut child = Command::new(std::env::current_exe().unwrap())
        .args(["--exact", "local_library_child", "--nocapture"])
        .env("CRYSTAL_LIBRARY_TEST_ROOT", root)
        .env("CRYSTAL_LIBRARY_TEST_MODE", mode)
        .env("CRYSTAL_LIBRARY_TEST_BARRIER", barrier)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::inherit())
        .spawn()
        .unwrap();
    let stdout = child.stdout.take().unwrap();
    let (sender, receiver) = mpsc::channel();
    std::thread::spawn(move || {
        for line in std::io::BufReader::new(stdout).lines() {
            if line.unwrap().contains("CRYSTAL_LIBRARY_TEST_BARRIER") {
                let _ = sender.send(());
                return;
            }
        }
    });
    let reached = receiver.recv_timeout(Duration::from_secs(30)).is_ok();
    let _ = child.kill();
    let _ = child.wait();
    assert!(reached, "child never reached named barrier {barrier}");
}
