// Tauri embeds this dependency for the application executable. Bare Rust unit
// test executables need their own activation context: rfd imports
// comctl32!TaskDialogIndirect, which exists only in Common-Controls v6.
fn main() {
    println!("cargo:rerun-if-changed=build.rs");
    let target = std::env::var("TARGET").unwrap_or_default();
    if !target.ends_with("windows-gnu") {return;}
    let out = std::path::PathBuf::from(std::env::var_os("OUT_DIR").unwrap());
    let manifest = out.join("file-service-tests.manifest");
    std::fs::write(&manifest, r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<assembly xmlns="urn:schemas-microsoft-com:asm.v1" manifestVersion="1.0">
<dependency><dependentAssembly><assemblyIdentity type="win32" name="Microsoft.Windows.Common-Controls" version="6.0.0.0" processorArchitecture="*" publicKeyToken="6595b64144ccf1df" language="*"/></dependentAssembly></dependency>
</assembly>"#).unwrap();
    let resource = out.join("file-service-tests.rc");
    std::fs::write(&resource, format!("1 24 \"{}\"\n", manifest.to_string_lossy().replace('\\', "/"))).unwrap();
    let object = out.join("file-service-tests.o");
    let windres = std::env::var_os("WINDRES").unwrap_or_else(|| "windres".into());
    let status = std::process::Command::new(windres).arg("--input").arg(resource).arg("--output").arg(&object).arg("--output-format=coff").status().expect("Windows GNU resource compiler is required");
    assert!(status.success(), "Unable to embed the Common-Controls v6 test manifest");
    // Link arguments affect this crate's unit-test executable, and are not
    // propagated through its rlib into the application executable.
    println!("cargo:rustc-link-arg={}", object.display());
}
