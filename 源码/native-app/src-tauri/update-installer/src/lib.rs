use tauri::{plugin::{Builder,TauriPlugin},Runtime};
#[cfg(target_os="android")]
use tauri::{Manager,plugin::PluginHandle};
#[cfg(target_os="android")]
pub struct Installer<R:Runtime>(PluginHandle<R>);
#[derive(serde::Serialize)]
#[serde(rename_all="camelCase")]
pub struct InstallRequest { pub path:String, pub app_id:String, pub sha256:String, pub size_bytes:u64, pub expected_version:String }
#[cfg(target_os="android")]
pub fn install<R:Runtime>(app:&tauri::AppHandle<R>,request:InstallRequest)->Result<(),String>{
    let plugin=app.state::<Installer<R>>();
    plugin.0.run_mobile_plugin::<serde_json::Value>("installVerified",request).map(|_|()).map_err(|_|"Android rejected the verified installation request.".into())
}
pub fn init<R:Runtime>()->TauriPlugin<R>{
    Builder::new("transight-update-installer").setup(|app,api|{
        #[cfg(target_os="android")] { let handle=api.register_android_plugin("com.transight.updateinstaller","UpdateInstallerPlugin")?;app.manage(Installer(handle)); }
        #[cfg(not(target_os="android"))] {let _=(app,api);}
        Ok(())
    }).build()
}
