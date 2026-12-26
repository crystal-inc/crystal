use std::{ptr, slice};

use windows_sys::Win32::{
    Foundation::{
        GetLastError, ERROR_ACCESS_DENIED, ERROR_NOT_FOUND, ERROR_NO_SUCH_LOGON_SESSION,
        ERROR_SERVICE_DISABLED, WIN32_ERROR,
    },
    Security::Credentials::{
        CredDeleteW, CredFree, CredReadW, CredWriteW, CREDENTIALW, CRED_MAX_CREDENTIAL_BLOB_SIZE,
        CRED_PERSIST_LOCAL_MACHINE, CRED_TYPE_GENERIC,
    },
};

use super::{CredentialError, Entry};

pub(super) const BLOB_LIMIT: usize = CRED_MAX_CREDENTIAL_BLOB_SIZE as usize;

impl Entry<'_> {
    fn target(&self) -> Result<Vec<u16>, CredentialError> {
        // WinCred keys a generic credential by target alone, not by username.
        if self.service.contains('\0') {
            return Err(CredentialError::StoreFailure);
        }
        Ok(format!("{}/{}\0", self.service, self.account)
            .encode_utf16()
            .collect())
    }

    pub(super) fn read(&self) -> Result<Option<Vec<u8>>, CredentialError> {
        let target = self.target()?;
        let mut credential = ptr::null_mut();
        // SAFETY: target is NUL-terminated and the out pointer is writable.
        if unsafe { CredReadW(target.as_ptr(), CRED_TYPE_GENERIC, 0, &mut credential) } == 0 {
            return match unsafe { GetLastError() } {
                ERROR_NOT_FOUND => Ok(None),
                code => Err(credential_error(code)),
            };
        }
        // SAFETY: CredReadW returns a single allocation containing the record
        // and its blob. Copy before freeing, and never slice a null empty blob.
        let bytes = unsafe {
            let Some(record) = credential.as_ref() else {
                return Err(CredentialError::StoreFailure);
            };
            let len = record.CredentialBlobSize as usize;
            let bytes = if len == 0 {
                Vec::new()
            } else {
                slice::from_raw_parts(record.CredentialBlob, len).to_vec()
            };
            CredFree(credential.cast());
            bytes
        };
        Ok(Some(bytes))
    }

    pub(super) fn write(&self, bytes: &[u8]) -> Result<(), CredentialError> {
        if bytes.len() > BLOB_LIMIT {
            return Err(CredentialError::StoreFailure);
        }
        let mut target = self.target()?;
        let credential = CREDENTIALW {
            Type: CRED_TYPE_GENERIC,
            TargetName: target.as_mut_ptr(),
            CredentialBlob: bytes.as_ptr().cast_mut(),
            CredentialBlobSize: bytes.len() as u32,
            // Persist across logins on this machine only, without roaming.
            Persist: CRED_PERSIST_LOCAL_MACHINE,
            ..Default::default()
        };
        // SAFETY: the target and blob stay alive for the synchronous input-only call.
        if unsafe { CredWriteW(&credential, 0) } == 0 {
            return Err(credential_error(unsafe { GetLastError() }));
        }
        Ok(())
    }

    pub(super) fn delete(&self) -> Result<(), CredentialError> {
        let target = self.target()?;
        // SAFETY: target is NUL-terminated and lives through the call.
        if unsafe { CredDeleteW(target.as_ptr(), CRED_TYPE_GENERIC, 0) } == 0 {
            let code = unsafe { GetLastError() };
            if code != ERROR_NOT_FOUND {
                return Err(credential_error(code));
            }
        }
        Ok(())
    }
}

fn credential_error(code: WIN32_ERROR) -> CredentialError {
    match code {
        ERROR_ACCESS_DENIED | ERROR_NO_SUCH_LOGON_SESSION | ERROR_SERVICE_DISABLED => {
            CredentialError::StoreUnavailable
        }
        _ => CredentialError::StoreFailure,
    }
}
