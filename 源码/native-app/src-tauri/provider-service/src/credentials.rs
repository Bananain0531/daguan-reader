use crate::ProviderError;
use zeroize::Zeroizing;

pub fn validate_key(key: &str) -> Result<(), ProviderError> {
    if key.is_empty() || key.len() > 512 || !key.bytes().all(|byte| byte.is_ascii_graphic()) {
        return Err(ProviderError::InvalidKey);
    }
    Ok(())
}

#[cfg(windows)]
mod platform {
    use super::*;
    use std::{ptr, slice};
    use windows_sys::Win32::{
        Foundation::{GetLastError, ERROR_NOT_FOUND},
        Security::Credentials::{
            CredDeleteW, CredFree, CredReadW, CredWriteW, CREDENTIALW,
            CRED_PERSIST_LOCAL_MACHINE, CRED_TYPE_GENERIC,
        },
    };
    use zeroize::Zeroize;

    fn target(app_id: &str) -> Vec<u16> {
        format!("{app_id}/deepseek").encode_utf16().chain([0]).collect()
    }

    pub fn read(app_id: &str) -> Result<Option<Zeroizing<Vec<u8>>>, ProviderError> {
        let target = target(app_id);
        let mut credential: *mut CREDENTIALW = ptr::null_mut();
        if unsafe { CredReadW(target.as_ptr(), CRED_TYPE_GENERIC, 0, &mut credential) } == 0 {
            return if unsafe { GetLastError() } == ERROR_NOT_FOUND {
                Ok(None)
            } else {
                Err(ProviderError::CredentialStore)
            };
        }
        let value = unsafe {
            let data = &mut *credential;
            let result = if data.CredentialBlob.is_null() || data.CredentialBlobSize == 0 {
                None
            } else {
                let blob = slice::from_raw_parts_mut(
                    data.CredentialBlob,
                    data.CredentialBlobSize as usize,
                );
                let copied = Zeroizing::new(blob.to_vec());
                blob.zeroize();
                Some(copied)
            };
            CredFree(credential.cast());
            result
        };
        Ok(value)
    }

    pub fn save(app_id: &str, mut key: Zeroizing<String>) -> Result<(), ProviderError> {
        validate_key(&key)?;
        let mut target = target(app_id);
        let mut credential: CREDENTIALW = unsafe { std::mem::zeroed() };
        credential.Type = CRED_TYPE_GENERIC;
        credential.TargetName = target.as_mut_ptr();
        credential.CredentialBlobSize = key.len() as u32;
        credential.CredentialBlob = unsafe { key.as_mut_vec().as_mut_ptr() };
        // LOCAL_MACHINE means persistent for this Windows user on this device.
        credential.Persist = CRED_PERSIST_LOCAL_MACHINE;
        if unsafe { CredWriteW(&credential, 0) } == 0 {
            return Err(ProviderError::CredentialStore);
        }
        Ok(())
    }

    pub fn remove(app_id: &str) -> Result<(), ProviderError> {
        let target = target(app_id);
        if unsafe { CredDeleteW(target.as_ptr(), CRED_TYPE_GENERIC, 0) } == 0
            && unsafe { GetLastError() } != ERROR_NOT_FOUND
        {
            return Err(ProviderError::CredentialStore);
        }
        Ok(())
    }
}

#[cfg(target_os = "android")]
mod platform {
    pub use crate::android_credentials::{read, remove, save};
}

#[cfg(not(any(windows, target_os = "android")))]
mod platform {
    use super::*;

    pub fn read(_: &str) -> Result<Option<Zeroizing<Vec<u8>>>, ProviderError> {
        Err(ProviderError::CredentialStore)
    }

    pub fn save(_: &str, key: Zeroizing<String>) -> Result<(), ProviderError> {
        validate_key(&key)?;
        Err(ProviderError::CredentialStore)
    }

    pub fn remove(_: &str) -> Result<(), ProviderError> {
        Err(ProviderError::CredentialStore)
    }
}

pub use platform::{read, remove, save};
