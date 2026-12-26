//! Check the selected file on extraction and again when restoring a binding. Native
//! compatibility is separate from the registry digest and never grants verified status.
use std::{
    env::consts::{ARCH, OS},
    fs,
    io::{self, Read, Seek, SeekFrom},
    path::Path,
};

pub(in crate::local_ai) fn runnable(path: &Path) -> bool {
    let Ok(metadata) = path.metadata() else {
        return false;
    };
    if !metadata.is_file() {
        return false;
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        if metadata.permissions().mode() & 0o111 == 0 {
            return false;
        }
    }
    // Preserve the existing macOS loader policy, including universal binaries and wrappers.
    if OS == "macos" {
        return true;
    }
    if OS == "windows"
        && !path
            .extension()
            .is_some_and(|ext| ext.eq_ignore_ascii_case("exe"))
    {
        return false;
    }
    fs::File::open(path)
        .and_then(compatible_image)
        .unwrap_or(false)
}

fn compatible_image(mut file: fs::File) -> io::Result<bool> {
    let mut magic = [0; 2];
    file.read_exact(&mut magic)?;
    match (OS, &magic) {
        ("linux", b"#!") => Ok(true),
        ("linux", b"\x7fE") => {
            // ELF64, little endian. e_machine is at byte 18 of the ELF header.
            let mut rest = [0; 18];
            file.read_exact(&mut rest)?;
            let machine = u16::from_le_bytes([rest[16], rest[17]]);
            Ok(rest.starts_with(b"LF\x02\x01\x01")
                && matches!((ARCH, machine), ("x86_64", 62) | ("aarch64", 183)))
        }
        ("windows", b"MZ") => {
            // The DOS header points to the PE signature followed by the COFF machine.
            file.seek(SeekFrom::Start(0x3c))?;
            let mut offset = [0; 4];
            file.read_exact(&mut offset)?;
            file.seek(SeekFrom::Start(u32::from_le_bytes(offset).into()))?;
            let mut header = [0; 6];
            file.read_exact(&mut header)?;
            let machine = u16::from_le_bytes([header[4], header[5]]);
            Ok(header.starts_with(b"PE\0\0")
                && matches!((ARCH, machine), ("x86_64", 0x8664) | ("aarch64", 0xaa64)))
        }
        _ => Ok(false),
    }
}
