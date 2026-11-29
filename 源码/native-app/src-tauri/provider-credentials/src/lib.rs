use tauri::{plugin::{Builder, TauriPlugin}, Runtime};

#[cfg(target_os = "android")]
mod android {
    use serde::{Deserialize, Serialize};
    use tauri::{plugin::PluginHandle, Runtime};
    use transight_provider_service::{android_credentials::CredentialStore, ProviderError};
    use zeroize::Zeroizing;

    pub struct Keystore<R: Runtime>(pub PluginHandle<R>);
    #[derive(Deserialize)]
    struct KeyResponse { key: Option<String> }
    #[derive(Serialize)]
    struct SaveRequest<'a> { key: &'a str }

    impl<R: Runtime> CredentialStore for Keystore<R> {
        fn read(&self) -> Result<Option<Zeroizing<Vec<u8>>>, ProviderError> {
            let response: KeyResponse = self.0.run_mobile_plugin("read", serde_json::json!({}))
                .map_err(|_| ProviderError::CredentialStore)?;
            Ok(response.key.map(|key| Zeroizing::new(key.into_bytes())))
        }
        fn save(&self, key: Zeroizing<String>) -> Result<(), ProviderError> {
            self.0.run_mobile_plugin::<()>("save", SaveRequest { key: &key })
                .map_err(|_| ProviderError::CredentialStore)
        }
        fn remove(&self) -> Result<(), ProviderError> {
            self.0.run_mobile_plugin::<()>("remove", serde_json::json!({}))
                .map_err(|_| ProviderError::CredentialStore)
        }
    }
}

pub fn init<R: Runtime>() -> TauriPlugin<R> {
    Builder::new("provider-credentials")
        // Returning true prevents Tauri's mobile-command fallback. Even a
        // webview with a mistakenly broadened ACL cannot invoke read/save.
        .invoke_handler(|invoke| {
            invoke.resolver.reject("forbidden");
            true
        })
        .setup(|_app, _api| {
            #[cfg(target_os = "android")]
            {
                let handle = _api.register_android_plugin("com.transight.credentials", "ProviderCredentialsPlugin")?;
                transight_provider_service::android_credentials::install(
                    _app.config().identifier.clone(), Box::new(android::Keystore(handle)),
                ).map_err(|_| std::io::Error::other("Credential store unavailable"))?;
            }
            Ok(())
        })
        .build()
}

#[cfg(all(test, not(target_os = "android")))]
mod tests {
    #[test]
    fn webview_cannot_call_any_native_credential_operation() {
        let mut context = tauri::test::mock_context(tauri::test::noop_assets());
        // Deliberately bypass the default deny ACL in this test. The native
        // plugin's handler must still stop mobile-command fallback on its own.
        for command in ["read", "save", "remove", "unknown"] {
            context.runtime_authority_mut().__allow_command(
                format!("plugin:provider-credentials|{command}"),
                tauri::utils::acl::ExecutionContext::Local,
            );
        }
        let app = tauri::test::mock_builder().plugin(super::init())
            .build(context).unwrap();
        let view = tauri::WebviewWindowBuilder::new(&app, "main", Default::default()).build().unwrap();
        for command in ["read", "save", "remove", "unknown"] {
            let response = tauri::test::get_ipc_response(&view, tauri::webview::InvokeRequest {
                cmd: format!("plugin:provider-credentials|{command}"),
                callback: tauri::ipc::CallbackFn(0),
                error: tauri::ipc::CallbackFn(1),
                url: "http://tauri.localhost".parse().unwrap(),
                body: tauri::ipc::InvokeBody::Json(serde_json::json!({"key":"synthetic-only"})),
                headers: Default::default(),
                invoke_key: tauri::test::INVOKE_KEY.to_string(),
            });
            assert_eq!(response.unwrap_err(), serde_json::json!("forbidden"));
        }
    }
}
