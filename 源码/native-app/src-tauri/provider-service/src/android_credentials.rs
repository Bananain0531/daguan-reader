//! Android's host injects a native Keystore bridge once at startup. This module
//! contains no filesystem fallback and never makes credentials a webview result.
use crate::{credentials::validate_key, ProviderError};
use std::sync::OnceLock;
use zeroize::Zeroizing;

pub trait CredentialStore: Send + Sync + 'static {
    fn read(&self) -> Result<Option<Zeroizing<Vec<u8>>>, ProviderError>;
    fn save(&self, key: Zeroizing<String>) -> Result<(), ProviderError>;
    fn remove(&self) -> Result<(), ProviderError>;
}

struct RegisteredStore {
    app_id: String,
    backend: Box<dyn CredentialStore>,
}

static STORE: OnceLock<RegisteredStore> = OnceLock::new();

pub fn install(app_id: String, backend: Box<dyn CredentialStore>) -> Result<(), ProviderError> {
    if app_id.is_empty() || app_id.len() > 256 {
        return Err(ProviderError::CredentialStore);
    }
    STORE.set(RegisteredStore { app_id, backend }).map_err(|_| ProviderError::CredentialStore)
}

fn store(app_id: &str) -> Result<&'static dyn CredentialStore, ProviderError> {
    let registered = STORE.get().ok_or(ProviderError::CredentialStore)?;
    if registered.app_id != app_id {
        return Err(ProviderError::Forbidden);
    }
    Ok(registered.backend.as_ref())
}

pub fn read(app_id: &str) -> Result<Option<Zeroizing<Vec<u8>>>, ProviderError> {
    let value = store(app_id)?.read()?;
    if let Some(key) = &value {
        let text = std::str::from_utf8(key).map_err(|_| ProviderError::CredentialStore)?;
        validate_key(text).map_err(|_| ProviderError::CredentialStore)?;
    }
    Ok(value)
}

pub fn save(app_id: &str, key: Zeroizing<String>) -> Result<(), ProviderError> {
    validate_key(&key)?;
    store(app_id)?.save(key)
}

pub fn remove(app_id: &str) -> Result<(), ProviderError> {
    store(app_id)?.remove()
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::{Arc, Mutex};

    struct SyntheticStore(Arc<Mutex<Option<Zeroizing<Vec<u8>>>>>);
    impl CredentialStore for SyntheticStore {
        fn read(&self) -> Result<Option<Zeroizing<Vec<u8>>>, ProviderError> {
            Ok(self.0.lock().unwrap().clone())
        }
        fn save(&self, key: Zeroizing<String>) -> Result<(), ProviderError> {
            *self.0.lock().unwrap() = Some(Zeroizing::new(key.as_bytes().to_vec()));
            Ok(())
        }
        fn remove(&self) -> Result<(), ProviderError> {
            *self.0.lock().unwrap() = None;
            Ok(())
        }
    }

    #[test]
    fn bridge_is_bound_to_app_and_rejects_invalid_or_corrupt_credentials() {
        let app = "com.transight.synthetic.android";
        assert!(matches!(read(app), Err(ProviderError::CredentialStore)));
        let data = Arc::new(Mutex::new(None));
        install(app.into(), Box::new(SyntheticStore(data.clone()))).unwrap();
        assert!(read(app).unwrap().is_none());
        save(app, Zeroizing::new("synthetic-key-only".into())).unwrap();
        assert_eq!(read(app).unwrap().unwrap().as_slice(), b"synthetic-key-only");
        assert_eq!(save(app, Zeroizing::new("key\nheader".into())), Err(ProviderError::InvalidKey));
        assert_eq!(save("different.app", Zeroizing::new("synthetic".into())), Err(ProviderError::Forbidden));
        assert!(matches!(read("different.app"), Err(ProviderError::Forbidden)));
        assert_eq!(remove("different.app"), Err(ProviderError::Forbidden));
        assert!(data.lock().unwrap().is_some());
        *data.lock().unwrap() = Some(Zeroizing::new(vec![0xff]));
        assert!(matches!(read(app), Err(ProviderError::CredentialStore)));
        remove(app).unwrap();
        assert!(read(app).unwrap().is_none());
        assert!(install(app.into(), Box::new(SyntheticStore(data))).is_err());
    }
}
