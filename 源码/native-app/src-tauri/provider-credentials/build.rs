fn main() {
    // No webview command permissions are generated. Native provider commands
    // alone may access this bridge through PluginHandle::run_mobile_plugin.
    tauri_plugin::Builder::new(&[]).android_path("android").build();
}
