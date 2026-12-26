//! The native host owns one job for the helper. Each provider has a second,
//! nested job whose last handle belongs to a small supervisor, never to the
//! provider. Cancelling its Node ChildProcess closes that job without PID walks.
use std::{
    env,
    ffi::OsString,
    io,
    os::windows::{
        ffi::OsStringExt,
        io::{AsRawHandle, FromRawHandle, OwnedHandle, RawHandle},
        process::CommandExt,
    },
    path::{Component, PathBuf, Prefix},
    process::{self, Child, Command},
    ptr::null_mut,
};
use windows_sys::Win32::{
    Foundation::DuplicateHandle,
    System::{
        JobObjects::{
            AssignProcessToJobObject, CreateJobObjectW, IsProcessInJob,
            JobObjectExtendedLimitInformation, SetInformationJobObject,
            JOBOBJECT_EXTENDED_LIMIT_INFORMATION, JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE,
        },
        SystemServices::JOB_OBJECT_QUERY,
        Threading::{
            GetCurrentProcess, OpenProcess, QueryFullProcessImageNameW, CREATE_NO_WINDOW,
            PROCESS_DUP_HANDLE, PROCESS_QUERY_LIMITED_INFORMATION,
        },
    },
};

fn new_job() -> io::Result<OwnedHandle> {
    // SAFETY: the unnamed job is non-inheritable. Its limits buffer lives
    // through SetInformationJobObject and the returned handle owns one reference.
    unsafe {
        let handle = CreateJobObjectW(std::ptr::null(), std::ptr::null());
        if handle.is_null() {
            return Err(io::Error::last_os_error());
        }
        let job = OwnedHandle::from_raw_handle(handle);
        let mut limits = JOBOBJECT_EXTENDED_LIMIT_INFORMATION::default();
        limits.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
        if SetInformationJobObject(
            job.as_raw_handle(),
            JobObjectExtendedLimitInformation,
            (&raw const limits).cast(),
            std::mem::size_of_val(&limits) as u32,
        ) == 0
        {
            return Err(io::Error::last_os_error());
        }
        Ok(job)
    }
}

fn assign(job: &OwnedHandle, process: RawHandle) -> io::Result<()> {
    // SAFETY: the process is a live child or the current process pseudo-handle.
    if unsafe { AssignProcessToJobObject(job.as_raw_handle(), process) } == 0 {
        return Err(io::Error::last_os_error());
    }
    Ok(())
}

pub(crate) fn own_process_tree(child: &Child) -> io::Result<OwnedHandle> {
    let job = new_job()?;
    assign(&job, child.as_raw_handle())?;
    Ok(job)
}

/// Only the private executor gets this descriptor. It cannot grant membership:
/// the host must already have assigned the caller's process tree to its job.
pub(crate) fn spawn_executor(command: &mut Command) -> io::Result<(Child, OwnedHandle)> {
    let job = new_job()?;
    let owner = format!("{}:{}", process::id(), job.as_raw_handle() as usize);
    let mut child = command
        .env("CRYSTAL_JOB_HOST", env::current_exe()?)
        .env("CRYSTAL_JOB_OWNER", owner)
        .spawn()?;
    if let Err(error) = assign(&job, child.as_raw_handle()) {
        let _ = child.kill();
        let _ = child.wait();
        return Err(error);
    }
    Ok((child, job))
}

fn belongs_to_executor(owner: &str) -> Option<bool> {
    let (pid, handle) = owner.split_once(':')?;
    let pid = pid.parse::<u32>().ok()?;
    let handle = handle.parse::<usize>().ok()?;
    if pid == process::id() || handle == 0 {
        return None;
    }
    // SAFETY: open a live owner by handle, verify its executable, and duplicate
    // only query rights. The OS checks both object type and actual membership.
    unsafe {
        let host = OpenProcess(
            PROCESS_DUP_HANDLE | PROCESS_QUERY_LIMITED_INFORMATION,
            0,
            pid,
        );
        if host.is_null() {
            return None;
        }
        let host = OwnedHandle::from_raw_handle(host);
        let mut path = vec![0u16; 32768];
        let mut length = path.len() as u32;
        if QueryFullProcessImageNameW(host.as_raw_handle(), 0, path.as_mut_ptr(), &mut length) == 0
        {
            return None;
        }
        let image = PathBuf::from(OsString::from_wide(&path[..length as usize]));
        if image.canonicalize().ok()? != env::current_exe().ok()?.canonicalize().ok()? {
            return None;
        }
        let mut job = null_mut();
        if DuplicateHandle(
            host.as_raw_handle(),
            handle as RawHandle,
            GetCurrentProcess(),
            &mut job,
            JOB_OBJECT_QUERY,
            0,
            0,
        ) == 0
        {
            return None;
        }
        let job = OwnedHandle::from_raw_handle(job);
        let mut member = 0;
        Some(
            IsProcessInJob(GetCurrentProcess(), job.as_raw_handle(), &mut member) != 0
                && member != 0,
        )
    }
}

/// Called before Tauri initialization. Public builds and standalone invocations
/// cannot use this mode. Direct native programs only, no shell or PATH search.
pub(crate) fn run_if_supervisor() {
    let mut args = env::args_os().skip(1);
    if args.next().as_deref() != Some(std::ffi::OsStr::new("--crystal-child-job")) {
        return;
    }
    let owner = args.next().and_then(|value| value.into_string().ok());
    let private = option_env!("CRYSTAL_LOCAL_AI_MANIFEST_SHA256").is_some_and(|digest| {
        digest.len() == 64 && digest.bytes().all(|byte| byte.is_ascii_hexdigit())
    });
    if !private || owner.as_deref().and_then(belongs_to_executor) != Some(true) {
        process::exit(126);
    }
    let Some(program) = args.next().map(PathBuf::from).filter(|path| {
        path.is_absolute()
            && matches!(path.components().next(), Some(Component::Prefix(prefix)) if matches!(prefix.kind(), Prefix::Disk(_)))
            && !path.as_os_str().as_encoded_bytes()[2..].contains(&b':')
            && path
                .extension()
                .is_some_and(|ext| ext.eq_ignore_ascii_case("exe"))
    }) else {
        process::exit(126)
    };
    let Ok(job) = new_job() else {
        process::exit(126)
    };
    // SAFETY: the pseudo-handle is valid for this process and is never closed.
    if assign(&job, unsafe { GetCurrentProcess() }).is_err() {
        process::exit(126);
    }
    let status = Command::new(program)
        .args(args)
        .env_remove("CRYSTAL_JOB_HOST")
        .env_remove("CRYSTAL_JOB_OWNER")
        .creation_flags(CREATE_NO_WINDOW)
        .status();
    // ExitProcess closes our non-inheritable job handle after forwarding the
    // exit code. Dropping it earlier would terminate this supervisor, too.
    process::exit(status.ok().and_then(|s| s.code()).unwrap_or(127));
}
