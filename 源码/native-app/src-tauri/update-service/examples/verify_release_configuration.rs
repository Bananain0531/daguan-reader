//! Read-only library verification, never a GUI or installer test.
use serde_json::Value;
use std::{env, fs, io::{Read, Write}, net::TcpListener, path::PathBuf, time::Duration};
use transight_update_service::{RunningRelease, UpdateService};

#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    let args: Vec<String> = env::args().skip(1).collect();
    if args.len() != 3 { return Err("Usage: verify_release_configuration <public-config.json> <actual stable.json> <running-version>".into()); }
    let config: Value = serde_json::from_slice(&fs::read(&args[0])?)?;
    let field = |name: &str| config.get(name).and_then(Value::as_str).ok_or_else(|| format!("Missing public setting {name}"));
    let source = field("TRANSIGHT_UPDATE_MANIFEST_URL")?;
    let key = field("TRANSIGHT_UPDATE_PUBLIC_KEY")?;
    let origin = field("TRANSIGHT_UPDATE_RELEASE_ORIGIN")?;
    if origin != "https://transight-app-api.transight-reader-bf889fbe.workers.dev" || source != format!("{origin}/api/updates/stable.json") { return Err("Unexpected production update source".into()); }
    let running = RunningRelease { version: args[2].clone(), app_id: "com.transight.reader.app".into(), platform: "windows-x86_64".into(), channel: "stable".into(), data_version: 1 };
    let temporary = tempfile::tempdir()?;
    let trust = PathBuf::from(temporary.path()).join("unused-isolated-trust");
    let production = UpdateService::new(running.clone(), Some(source), Some(key), Some(origin), trust.clone(), false)?;
    if !production.status().configured { return Err("Production update configuration did not enable the service".into()); }
    let bytes = fs::read(&args[1])?;
    if bytes.len() > 65536 { return Err("Manifest exceeds local fixture limit".into()); }
    let listener = TcpListener::bind("127.0.0.1:0")?;
    listener.set_nonblocking(true)?;
    let address = listener.local_addr()?;
    let server = std::thread::spawn(move || -> Result<(), String> {
        let deadline = std::time::Instant::now() + Duration::from_secs(15);
        let mut connection = loop {
            match listener.accept() {
                Ok((socket, _)) => break socket,
                Err(error) if error.kind() == std::io::ErrorKind::WouldBlock && std::time::Instant::now() < deadline => std::thread::sleep(Duration::from_millis(10)),
                Err(error) => return Err(error.to_string()),
            }
        };
        connection.set_read_timeout(Some(Duration::from_secs(5))).map_err(|e|e.to_string())?;
        let mut request = [0u8; 4096];
        let received = connection.read(&mut request).map_err(|e|e.to_string())?;
        if !request[..received].starts_with(b"GET /api/updates/stable.json HTTP/1.1\r\n") { return Err("Unexpected fixture request".into()); }
        connection.write_all(format!("HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n", bytes.len()).as_bytes()).map_err(|e|e.to_string())?;
        connection.write_all(&bytes).map_err(|e|e.to_string())?;
        Ok(())
    });
    let local_source = format!("http://{address}/api/updates/stable.json");
    let fixture = UpdateService::new(running, Some(&local_source), Some(key), Some(origin), trust.clone(), true)?;
    let checked = fixture.check().await;
    server.join().map_err(|_|"Local fixture thread failed")??;
    let check = checked?;
    if check.state != "up_to_date" || !check.signature_verified || !check.status.configured || check.available_version.as_deref() != Some(args[2].as_str()) { return Err("Actual signed release did not verify as the running version".into()); }
    if trust.exists() { return Err("Same-version check unexpectedly wrote trust data".into()); }
    println!("{}", serde_json::json!({"status":"passed","scope":"UpdateService Rust library; no GUI, no public endpoint, no installer execution","productionConfiguration":production.status(),"productionManifestUrl":source,"productionReleaseOrigin":origin,"manifestTransport":"isolated-local-loopback","check":check,"realCredentialsLoaded":false,"userDataRead":false,"installerExecuted":false,"persistentDataWritten":false}));
    Ok(())
}
