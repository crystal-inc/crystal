//! Restart without two Crystals running at once. Tauri starts the new process
//! before the old one exits, so the Dock treats the pinned icon as taken and
//! adds another one (tauri-apps/tauri#16449). Remove this module when Tauri's
//! own restart waits for the old process.
use std::{
    ffi::OsStr,
    io,
    os::unix::process::CommandExt,
    path::Path,
    process::{Child, Command, Stdio},
};
use tauri::{AppHandle, Manager};

// LaunchServices, which the Dock follows, still lists an app for up to 0.2 s
// after its process is gone, so the script waits for both. By then a link or a
// Dock click may have opened Crystal, and `open` without -n joins that copy.
// A process stuck while exiting must not leave the person without Crystal:
// after 200 tries, at least 10 seconds, -n opens a new copy beside it. An
// update may rename the executable, so the fallback prefers the name in the
// installed bundle.
const SCRIPT: &str = r#"pid=$1 open=$2 lsappinfo=$3 bundle=$4 executable=$5
shift 5
running() {
  kill -0 "$pid" 2>/dev/null || [ -n "$("$lsappinfo" find pid="$pid" 2>/dev/null)" ]
}
new=-n
tries=0
while [ "$tries" -lt 200 ]; do
  running || { new=; break; }
  /bin/sleep 0.05
  tries=$((tries + 1))
done
"$open" ${new:+"$new"} "$bundle" --args "$@" && exit
name=$(/usr/bin/plutil -extract CFBundleExecutable raw "$bundle/Contents/Info.plist") &&
  [ -x "$bundle/Contents/MacOS/$name" ] && executable=$bundle/Contents/MacOS/$name
exec "$executable" "$@"
"#;

pub(crate) fn enclosing_bundle(executable: &Path) -> Option<&Path> {
    executable
        .ancestors()
        .nth(3)
        .filter(|path| path.extension().is_some_and(|extension| extension == "app"))
}

struct Tools<'a> {
    open: &'a Path,
    lsappinfo: &'a Path,
}

/// The last step of a requested restart, after every service has shut down.
/// The person asked for it in Crystal, so the new version comes to the front.
/// Returns only when it could not take over. Tauri then restarts its own way.
pub(crate) fn exit_and_relaunch(app: &AppHandle) {
    let env = app.env();
    let Ok(executable) = tauri::process::current_binary(&env) else {
        return;
    };
    let Some(bundle) = enclosing_bundle(&executable) else {
        return;
    };
    match spawn_waiter(
        Tools {
            open: Path::new("/usr/bin/open"),
            lsappinfo: Path::new("/usr/bin/lsappinfo"),
        },
        std::process::id(),
        bundle,
        &executable,
        env.args_os.iter().skip(1),
    ) {
        Ok(_) => {
            app.cleanup_before_exit();
            std::process::exit(0);
        }
        Err(error) => eprintln!("[crystal-native] could not wait to relaunch: {error}"),
    }
}

/// The waiter outlives this process: it has its own process group, which
/// launchd does not end with the app, and none of the app's standard streams.
fn spawn_waiter(
    tools: Tools,
    pid: u32,
    bundle: &Path,
    executable: &Path,
    args: impl IntoIterator<Item = impl AsRef<OsStr>>,
) -> io::Result<Child> {
    Command::new("/bin/sh")
        .args(["-c", SCRIPT, "crystal-relaunch"])
        .arg(pid.to_string())
        .arg(tools.open)
        .arg(tools.lsappinfo)
        .arg(bundle)
        .arg(executable)
        .args(args)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .process_group(0)
        .spawn()
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{fs, os::unix::fs::PermissionsExt, time::Duration};

    fn script(path: &Path, body: &str) {
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(path, format!("#!/bin/sh\n{body}\n")).unwrap();
        fs::set_permissions(path, fs::Permissions::from_mode(0o755)).unwrap();
    }

    #[test]
    fn the_new_version_opens_only_after_the_old_app_is_gone() {
        let dir = tempfile::tempdir().unwrap();
        let file = |name: &str| dir.path().join(name);
        let (open, lsappinfo, listed, log) =
            (file("open"), file("lsappinfo"), file("listed"), file("log"));
        script(
            &open,
            &format!("printf '%s\\n' \"$@\" > '{}'", log.display()),
        );
        script(&lsappinfo, &format!("cat '{}'", listed.display()));
        fs::write(&listed, "ASN:0x0-0x1:\n").unwrap();
        let bundle = file("Crystal Test.app");
        let mut old = Command::new("/bin/sleep").arg("60").spawn().unwrap();
        let tools = Tools {
            open: &open,
            lsappinfo: &lsappinfo,
        };
        let mut waiter =
            spawn_waiter(tools, old.id(), &bundle, &file("unused"), ["two words"]).unwrap();

        std::thread::sleep(Duration::from_millis(300));
        let while_running = log.exists();
        old.kill().unwrap();
        old.wait().unwrap();
        std::thread::sleep(Duration::from_millis(300));
        let while_listed = log.exists();
        fs::remove_file(&listed).unwrap();

        assert!(waiter.wait().unwrap().success());
        assert!(!while_running, "opened while the old process was running");
        assert!(!while_listed, "opened while macOS still listed the old app");
        assert_eq!(
            fs::read_to_string(&log).unwrap(),
            format!("{}\n--args\ntwo words\n", bundle.display())
        );
    }

    #[test]
    fn a_failed_open_runs_the_installed_executable_directly() {
        let dir = tempfile::tempdir().unwrap();
        let bundle = dir.path().join("Crystal's \"Test\".app");
        let log = dir.path().join("log");
        let executable = |name: &str| bundle.join("Contents/MacOS").join(name);
        for name in ["original", "renamed"] {
            let body = format!("printf '%s\\n' {name} \"$@\" > '{}'", log.display());
            script(&executable(name), &body);
        }
        let relaunch = || {
            let mut old = Command::new("/usr/bin/true").spawn().unwrap();
            old.wait().unwrap();
            let tools = Tools {
                open: Path::new("/usr/bin/false"),
                lsappinfo: Path::new("/usr/bin/true"),
            };
            let original = executable("original");
            let mut waiter =
                spawn_waiter(tools, old.id(), &bundle, &original, ["two words"]).unwrap();
            assert!(waiter.wait().unwrap().success());
            fs::read_to_string(&log).unwrap()
        };

        assert_eq!(
            relaunch(),
            "original\ntwo words\n",
            "no readable Info.plist"
        );
        fs::write(
            bundle.join("Contents/Info.plist"),
            r#"<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict><key>CFBundleExecutable</key><string>renamed</string></dict></plist>"#,
        )
        .unwrap();
        assert_eq!(relaunch(), "renamed\ntwo words\n");
    }
}
