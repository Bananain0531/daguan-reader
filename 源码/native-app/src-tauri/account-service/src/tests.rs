use super::*;
use std::sync::atomic::{AtomicUsize, Ordering};
use tokio::{io::{AsyncReadExt,AsyncWriteExt},net::{TcpListener,TcpStream},sync::Notify,task::JoinHandle};

#[derive(Clone)]
struct Incoming { path:String, method:String, headers:HashMap<String,String>, body:String }
struct Reply { status:u16, mime:&'static str, headers:Vec<(&'static str,String)>, body:Vec<u8>, headers_sent:Option<Arc<Notify>>, gate:Option<Arc<Notify>> }
impl Reply {
    fn json(value:Value)->Self {Self{status:200,mime:"application/json",headers:vec![],body:value.to_string().into_bytes(),headers_sent:None,gate:None}}
}
struct Mock { origin:String, incoming:Arc<Mutex<Vec<Incoming>>>, task:JoinHandle<()> }
impl Drop for Mock {fn drop(&mut self){self.task.abort();}}
impl Mock {
    async fn start(handler:impl Fn(Incoming)->Reply+Send+Sync+'static)->Self {
        let listener=TcpListener::bind("127.0.0.1:0").await.unwrap();
        let origin=format!("http://{}",listener.local_addr().unwrap());
        let incoming=Arc::new(Mutex::new(Vec::new()));let captured=Arc::clone(&incoming);let handler=Arc::new(handler);
        let task=tokio::spawn(async move {while let Ok((stream,_))=listener.accept().await {let handler=Arc::clone(&handler);let captured=Arc::clone(&captured);tokio::spawn(async move {serve(stream,handler,captured).await;});}});
        Self{origin,incoming,task}
    }
    fn bridge(&self)->AccountService {AccountService::new(Some(&self.origin),true).unwrap()}
}
async fn serve(mut stream:TcpStream,handler:Arc<impl Fn(Incoming)->Reply>,captured:Arc<Mutex<Vec<Incoming>>>){
    let mut bytes=Vec::new();let mut chunk=[0u8;4096];
    let header_end=loop {let Ok(n)=stream.read(&mut chunk).await else{return;};if n==0{return;}bytes.extend_from_slice(&chunk[..n]);if let Some(pos)=bytes.windows(4).position(|w|w==b"\r\n\r\n"){break pos+4;}if bytes.len()>64000{return;}};
    let text=String::from_utf8_lossy(&bytes[..header_end]);let mut lines=text.split("\r\n");let mut first=lines.next().unwrap().split_whitespace();let method=first.next().unwrap().to_owned();let path=first.next().unwrap().to_owned();
    let headers:HashMap<String,String>=lines.filter_map(|line|line.split_once(':').map(|(k,v)|(k.to_lowercase(),v.trim().to_owned()))).collect();
    let length=headers.get("content-length").and_then(|v|v.parse::<usize>().ok()).unwrap_or(0);
    while bytes.len()<header_end+length {let Ok(n)=stream.read(&mut chunk).await else{return;};if n==0{return;}bytes.extend_from_slice(&chunk[..n]);}
    let request=Incoming{path,method,headers,body:String::from_utf8_lossy(&bytes[header_end..header_end+length]).into_owned()};captured.lock().unwrap().push(request.clone());
    let reply=handler(request);let mut head=format!("HTTP/1.1 {} Result\r\nContent-Type: {}\r\nContent-Length: {}\r\nConnection: close\r\n",reply.status,reply.mime,reply.body.len());
    for(name,value)in &reply.headers {head.push_str(&format!("{name}: {value}\r\n"));}head.push_str("\r\n");
    if stream.write_all(head.as_bytes()).await.is_err(){return;}if let Some(notify)=reply.headers_sent{notify.notify_one();}if let Some(gate)=reply.gate{gate.notified().await;}
    let _=stream.write_all(&reply.body).await;let _=stream.shutdown().await;
}
async fn call(bridge:&AccountService,path:&str,method:&str,body:Option<&str>,id:&str)->ServiceResponse {
    bridge.request(path.into(),method.into(),body.map(|v|Zeroizing::new(v.to_owned())),id.into()).await
}

#[test]
fn configured_origin_paths_and_payloads_are_fail_closed(){
    for bad in ["http://example.com","https://user:pass@example.com","https://example.com/x","https://example.com/a/..","https://example.com/?x=1","https://example.com/#x","https://example.com\\@evil.invalid"] {assert!(validated_origin(bad,false).is_err(),"{bad}");}
    assert!(validated_origin("https://accounts.example.invalid",false).is_ok());
    assert!(validated_origin("http://127.0.0.1:1234",false).is_err());
    for bad in ["https://evil.invalid/api/account","//evil/api/account","/api/account?x=1","/api/account/../wallet","/api/admin/accounts/a%2fb/usage","/api/account/import-legacy","/api/assist/translate"]{assert!(allowed_path(bad,"GET").is_none());}
    assert!(allowed_path("/api/admin/reconciliations/uuid-123/settle","POST").is_some());
    assert!(allowed_path("/api/wallet/recharges","GET").is_none());
    assert!(validate_body("POST",PathKind::Billing,Some("[]")).is_err());
    let valid=json!({"reason":"字".repeat(3000)}).to_string();assert!(valid.len()>8000);assert!(validate_body("POST",PathKind::Billing,Some(&valid)).is_ok());
    let too_long=json!({"reason":"x".repeat(8000)}).to_string();assert_eq!(validate_body("POST",PathKind::Billing,Some(&too_long)).unwrap_err().status,413);
}

#[test]
fn skin_routes_allow_only_catalog_and_fixed_purchase_download_actions() {
    assert!(allowed_path("/api/skins", "GET").is_some());
    assert!(allowed_path("/api/skins", "POST").is_none());
    for id in ["jiangnan-mist", "qinglv-mountains"] {
        assert!(allowed_path(&format!("/api/skins/{id}/download"), "GET").is_some());
        assert!(allowed_path(&format!("/api/skins/{id}/purchase"), "POST").is_some());
        assert!(allowed_path(&format!("/api/skins/{id}/download"), "POST").is_none());
        assert!(allowed_path(&format!("/api/skins/{id}/purchase"), "GET").is_none());
    }
    for path in ["/api/skins/unknown/download", "/api/skins/jiangnan-mist/download?user=other",
        "/api/skins/%6Aiangnan-mist/download", "/api/skins/jiangnan-mist/../download"] {
        assert!(allowed_path(path, "GET").is_none());
    }
}

#[tokio::test]
async fn missing_service_is_503_and_never_infers_a_site(){
    let bridge=AccountService::new(None,false).unwrap();assert!(!bridge.status().configured);assert_eq!(bridge.status().origin,None);
    let response=call(&bridge,"/api/account","GET",None,"missing-0001").await;assert_eq!(response.status,503);assert!(response.body.contains("service_not_configured"));
}

#[tokio::test]
async fn cookie_session_stays_native_auth_tokens_are_removed_and_reader_account_is_preserved(){
    let account=json!({"mode":"transight","user":{"id":"transight:raw-id","name":"Reader","username":"reader","email":null,"provider":"transight","emailVerified":false},"emailEnabled":false,"legacy":null});let wanted=account.clone();
    let mock=Mock::start(move|request|{
        if request.path=="/api/auth/sign-in/username" {let mut r=Reply::json(json!({"token":"SYNTHETIC-TOKEN","session":{"token":"SYNTHETIC-SESSION"},"user":{"id":"raw-id","name":"Reader","username":"reader","password":"NEVER-RETURN","emailVerified":false}}));r.headers.push(("Set-Cookie","session=SYNTHETIC-COOKIE; Path=/; HttpOnly".into()));r}
        else {Reply::json(account.clone())}
    }).await;let bridge=mock.bridge();
    let login=call(&bridge,"/api/auth/sign-in/username","POST",Some("{\"username\":\"reader\",\"password\":\"synthetic-only-password\"}"),"signin-00001").await;
    assert_eq!(login.status,200);assert!(!login.body.contains("SYNTHETIC-TOKEN"));assert!(!login.body.contains("SYNTHETIC-SESSION"));assert!(!login.body.contains("NEVER-RETURN"));
    let response=call(&bridge,"/api/account","GET",None,"account-0001").await;assert_eq!(serde_json::from_str::<Value>(&response.body).unwrap(),wanted);
    let seen=mock.incoming.lock().unwrap();assert_eq!(seen[0].method,"POST");assert!(seen[0].body.contains("synthetic-only-password"));assert_eq!(seen[0].headers.get("origin"),Some(&mock.origin));assert!(seen[1].headers.get("cookie").unwrap().contains("SYNTHETIC-COOKIE"));assert!(!seen[0].headers.contains_key("authorization"));
    drop(seen);let restarted=mock.bridge();call(&restarted,"/api/account","GET",None,"restart-0001").await;assert!(!mock.incoming.lock().unwrap().last().unwrap().headers.contains_key("cookie"));
}

#[tokio::test]
async fn billing_payload_remains_exact_and_errors_are_not_retried(){
    let payload=json!({"balanceMicros":123456,"heldMicros":4321,"pricingVersion":"v1","recentLedger":[{"id":"ledger","amount":100,"details_json":"{\"preserved\":true}"}]});let expected=payload.to_string();
    let mock=Mock::start(move|_|{let mut r=Reply::json(payload.clone());r.status=409;r}).await;let bridge=mock.bridge();
    let body="{\"idempotencyKey\":\"fixed-key-123\",\"reason\":\"synthetic\",\"amountMicros\":100}";
    let response=call(&bridge,"/api/admin/accounts/user-1/credit","POST",Some(body),"credit-00001").await;assert_eq!(response.status,409);assert_eq!(response.body,expected);
    let seen=mock.incoming.lock().unwrap();assert_eq!(seen.len(),1);assert_eq!(seen[0].body,body);
}

#[tokio::test]
async fn redirects_are_rejected_and_unknown_paths_never_reach_network(){
    let mock=Mock::start(|_|{let mut r=Reply::json(json!({}));r.status=302;r.headers.push(("Location","/api/wallet".into()));r}).await;let bridge=mock.bridge();
    let denied=call(&bridge,"/api/account?redirect=1","GET",None,"invalid-0001").await;assert_eq!(denied.status,400);assert_eq!(mock.incoming.lock().unwrap().len(),0);
    let response=call(&bridge,"/api/account","GET",None,"redirect-001").await;assert_eq!(response.status,502);assert_eq!(mock.incoming.lock().unwrap().len(),1);
}

#[tokio::test]
async fn cancellation_drops_the_inflight_future_and_pre_cancellation_prevents_sending(){
    let sent=Arc::new(Notify::new());let gate=Arc::new(Notify::new());let(s,g)=(Arc::clone(&sent),Arc::clone(&gate));
    let mock=Mock::start(move|_|{let mut r=Reply::json(json!({"slow":true}));r.headers_sent=Some(Arc::clone(&s));r.gate=Some(Arc::clone(&g));r}).await;let bridge=Arc::new(mock.bridge());let b=Arc::clone(&bridge);
    let task=tokio::spawn(async move{call(&b,"/api/account","GET",None,"cancel-00001").await});sent.notified().await;assert!(bridge.cancel("cancel-00001").unwrap().cancelled);
    let response=tokio::time::timeout(Duration::from_secs(2),task).await.unwrap().unwrap();assert_eq!(response.status,499);
    bridge.cancel("before-00001").unwrap();let response=call(&bridge,"/api/account","GET",None,"before-00001").await;assert_eq!(response.status,499);assert_eq!(mock.incoming.lock().unwrap().len(),1);gate.notify_one();
}

#[tokio::test]
async fn abort_closes_the_unfinished_http_response_connection(){
    let listener=TcpListener::bind("127.0.0.1:0").await.unwrap();let origin=format!("http://{}",listener.local_addr().unwrap());let sent=Arc::new(Notify::new());let s=Arc::clone(&sent);
    let server=tokio::spawn(async move {
        let(mut stream,_)=listener.accept().await.unwrap();let mut bytes=Vec::new();let mut chunk=[0u8;1024];
        while !bytes.windows(4).any(|w|w==b"\r\n\r\n") {let n=stream.read(&mut chunk).await.unwrap();assert!(n>0);bytes.extend_from_slice(&chunk[..n]);}
        stream.write_all(b"HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: 1000\r\nConnection: close\r\n\r\n").await.unwrap();s.notify_one();
        let mut next=[0u8;1];stream.read(&mut next).await
    });
    let bridge=Arc::new(AccountService::new(Some(&origin),true).unwrap());let b=Arc::clone(&bridge);let request=tokio::spawn(async move{call(&b,"/api/account","GET",None,"socketabort-1").await});sent.notified().await;bridge.cancel("socketabort-1").unwrap();assert_eq!(request.await.unwrap().status,499);
    let closed=tokio::time::timeout(Duration::from_secs(2),server).await.expect("cancelled reqwest future must close its unfinished TCP response").unwrap();assert!(matches!(closed,Ok(0))||closed.is_err());
}

#[tokio::test]
async fn signout_retires_the_jar_and_late_signin_cannot_restore_it(){
    let sent=Arc::new(Notify::new());let gate=Arc::new(Notify::new());let(s,g)=(Arc::clone(&sent),Arc::clone(&gate));
    let mock=Mock::start(move|request|{if request.path=="/api/auth/sign-in/username"{let mut r=Reply::json(json!({"user":{"id":"old"},"token":"old"}));r.headers.push(("Set-Cookie","session=OLD-SYNTHETIC; Path=/; HttpOnly".into()));r.headers_sent=Some(Arc::clone(&s));r.gate=Some(Arc::clone(&g));r}else{Reply::json(json!({"success":true}))}}).await;
    let bridge=Arc::new(mock.bridge());let b=Arc::clone(&bridge);let old=tokio::spawn(async move{call(&b,"/api/auth/sign-in/username","POST",Some("{}"),"oldlogin-001").await});sent.notified().await;
    let logout=call(&bridge,"/api/auth/sign-out","POST",Some("{}"),"signout-0001").await;assert_eq!(logout.status,200);assert_eq!(old.await.unwrap().status,499);gate.notify_one();
    call(&bridge,"/api/account","GET",None,"signedout-001").await;
    assert!(!mock.incoming.lock().unwrap().last().unwrap().headers.contains_key("cookie"));
}

#[tokio::test]
async fn malformed_login_json_cannot_keep_a_cookie_from_its_headers(){
    let mock=Mock::start(|request|{if request.path=="/api/auth/sign-in/username" {let mut r=Reply::json(json!({}));r.body=b"{bad-json".to_vec();r.headers.push(("Set-Cookie","session=FAILED-SYNTHETIC; Path=/; HttpOnly".into()));r}else{Reply::json(json!({"user":null}))}}).await;let bridge=mock.bridge();
    let response=call(&bridge,"/api/auth/sign-in/username","POST",Some("{}"),"badjson-0001").await;assert_eq!(response.status,502);
    call(&bridge,"/api/account","GET",None,"afterbad-001").await;assert!(!mock.incoming.lock().unwrap().last().unwrap().headers.contains_key("cookie"));
}

#[tokio::test]
async fn truncated_login_body_cannot_keep_a_cookie_from_its_headers(){
    let listener=TcpListener::bind("127.0.0.1:0").await.unwrap();let origin=format!("http://{}",listener.local_addr().unwrap());
    let server=tokio::spawn(async move {
        let(mut stream,_)=listener.accept().await.unwrap();let mut bytes=Vec::new();let mut chunk=[0u8;1024];
        while !bytes.windows(4).any(|w|w==b"\r\n\r\n") {let n=stream.read(&mut chunk).await.unwrap();assert!(n>0);bytes.extend_from_slice(&chunk[..n]);}
        stream.write_all(b"HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nSet-Cookie: session=TRUNCATED-SYNTHETIC; Path=/; HttpOnly\r\nContent-Length: 1000\r\nConnection: close\r\n\r\n{}").await.unwrap();stream.shutdown().await.unwrap();drop(stream);
        let(mut next,_)=listener.accept().await.unwrap();let mut request=Vec::new();while !request.windows(4).any(|w|w==b"\r\n\r\n"){let n=next.read(&mut chunk).await.unwrap();assert!(n>0);request.extend_from_slice(&chunk[..n]);}next.write_all(b"HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: 13\r\nConnection: close\r\n\r\n{\"user\":null}").await.unwrap();String::from_utf8(request).unwrap()
    });
    let bridge=AccountService::new(Some(&origin),true).unwrap();let response=call(&bridge,"/api/auth/sign-in/username","POST",Some("{}"),"truncated-01").await;assert_eq!(response.status,503);
    assert_eq!(call(&bridge,"/api/account","GET",None,"aftertrunc-1").await.status,200);let request=server.await.unwrap();assert!(!request.to_ascii_lowercase().contains("cookie:"));
}

#[tokio::test]
async fn qr_is_same_origin_validated_raster_or_explicitly_unavailable(){
    let png={let image=image::RgbImage::from_pixel(64,64,image::Rgb([24,42,60]));let mut bytes=Cursor::new(Vec::new());image.write_to(&mut bytes,image::ImageFormat::Png).unwrap();bytes.into_inner()};
    let downloads=Arc::new(AtomicUsize::new(0));let d=Arc::clone(&downloads);
    let mock=Mock::start(move|request|{if request.path=="/payment-qr.png"{d.fetch_add(1,Ordering::SeqCst);Reply{status:200,mime:"image/png",headers:vec![],body:png.clone(),headers_sent:None,gate:None}}else{Reply::json(json!({"balanceMicros":12,"recharge":{"qrUrl":"/payment-qr.png","instructions":"verify"}}))}}).await;let bridge=mock.bridge();
    let response=call(&bridge,"/api/wallet","GET",None,"qrimage-0001").await;assert_eq!(response.status,200);let value:Value=serde_json::from_str(&response.body).unwrap();assert!(value["recharge"]["qrUrl"].as_str().unwrap().starts_with("data:image/png;base64,"));assert_eq!(value["balanceMicros"],12);assert_eq!(downloads.load(Ordering::SeqCst),1);
    let origin=Url::parse(&mock.origin).unwrap();for bad in ["https://other.invalid/payment-qr.png","/api/account","/payment-qr.svg","/payment-qr.png?token=secret","//evil/payment-qr.png","/public/../payment-qr.png"]{assert!(qr_url(&origin,bad).is_none());}
    let bad=Mock::start(|_|Reply::json(json!({"balanceMicros":34,"recharge":{"qrUrl":"https://evil.invalid/payment-qr.jpg","instructions":"keep"}}))).await;
    let response=call(&bad.bridge(),"/api/wallet","GET",None,"qrdenied-001").await;let value:Value=serde_json::from_str(&response.body).unwrap();assert!(value["recharge"]["qrUrl"].is_null());assert!(value["recharge"]["instructions"].as_str().unwrap().contains("无法安全读取"));assert_eq!(bad.incoming.lock().unwrap().len(),1);
}

async fn open(bridge:&AccountService,id:&str)->Result<StreamOpened,ServiceError>{bridge.stream_open("/api/assist/v2".into(),"POST".into(),Some(Zeroizing::new("{\"task\":\"reading\",\"stream\":true}".into())),id.into()).await}
async fn drain(bridge:&AccountService,id:&str)->Result<Vec<u8>,ServiceError>{let mut output=Vec::new();loop{let part=bridge.stream_read(id.into()).await?;if part.done{return Ok(output);}output.extend(part.chunk.unwrap());}}
async fn until_reading(bridge:&AccountService,id:&str){tokio::time::timeout(Duration::from_secs(1),async{loop{if bridge.state.lock().unwrap().streams.get(id).is_some_and(|slot|slot.reading){break;}tokio::task::yield_now().await;}}).await.unwrap();}
async fn consume_whole_request(socket:&mut TcpStream){let mut bytes=Vec::new();let mut chunk=[0u8;4096];let end=loop{let n=socket.read(&mut chunk).await.unwrap();assert!(n>0);bytes.extend_from_slice(&chunk[..n]);if let Some(pos)=bytes.windows(4).position(|w|w==b"\r\n\r\n"){break pos+4;}};let headers=String::from_utf8_lossy(&bytes[..end]);let length=headers.lines().filter_map(|line|line.split_once(':')).find(|(name,_)|name.eq_ignore_ascii_case("content-length")).map(|(_,value)|value.trim().parse::<usize>().unwrap()).unwrap_or(0);while bytes.len()<end+length{let n=socket.read(&mut chunk).await.unwrap();assert!(n>0);bytes.extend_from_slice(&chunk[..n]);}}

#[tokio::test]
async fn stream_open_returns_headers_without_buffering_and_each_pull_is_exclusive(){
    let gate=Arc::new(Notify::new());let g=Arc::clone(&gate);let mock=Mock::start(move|_|{let mut r=Reply::json(json!({"delta":"你好🦊"}));r.mime="application/vnd.transight.nearby+ndjson; charset=utf-8";r.gate=Some(Arc::clone(&g));r}).await;let bridge=Arc::new(mock.bridge());
    let opened=tokio::time::timeout(Duration::from_millis(500),open(&bridge,"pull-headers1")).await.unwrap().unwrap();assert_eq!(opened.status,200);assert_eq!(opened.content_type,"application/vnd.transight.nearby+ndjson; charset=utf-8");
    assert_eq!(bridge.state.lock().unwrap().streams["pull-headers1"].bytes,0);
    assert_eq!(open(&bridge,"pull-headers1").await.unwrap_err().status,409);
    let b=Arc::clone(&bridge);let first=tokio::spawn(async move{b.stream_read("pull-headers1".into()).await});until_reading(&bridge,"pull-headers1").await;
    assert_eq!(bridge.stream_read("pull-headers1".into()).await.unwrap_err().code,"concurrent_stream_read");gate.notify_one();
    let first=first.await.unwrap().unwrap();assert!(!first.done);let mut data=first.chunk.unwrap();data.extend(drain(&bridge,"pull-headers1").await.unwrap());assert_eq!(serde_json::from_slice::<Value>(&data).unwrap(),json!({"delta":"你好🦊"}));assert!(bridge.state.lock().unwrap().streams.is_empty());let captured=mock.incoming.lock().unwrap();assert_eq!(captured.len(),1);assert!(captured[0].headers["accept"].contains("application/vnd.transight.nearby+ndjson"));
}

#[tokio::test]
async fn stream_preserves_every_fragmented_byte_without_text_reencoding(){
    let listener=TcpListener::bind("127.0.0.1:0").await.unwrap();let origin=format!("http://{}",listener.local_addr().unwrap());let expected=b"{\"delta\":\"\xe4\xbd\xa0\xf0\x9f\xa6\x8a\"}\n\xff\0".to_vec();let source=expected.clone();
    let server=tokio::spawn(async move{let(mut socket,_)=listener.accept().await.unwrap();consume_whole_request(&mut socket).await;socket.write_all(b"HTTP/1.1 200 OK\r\nContent-Type: application/vnd.transight.nearby+ndjson;charset=utf-8\r\nTransfer-Encoding: chunked\r\nConnection: close\r\n\r\n").await.unwrap();for byte in source{socket.write_all(&[b'1',b'\r',b'\n',byte,b'\r',b'\n']).await.unwrap();}socket.write_all(b"0\r\n\r\n").await.unwrap();});
    let bridge=AccountService::new(Some(&origin),true).unwrap();open(&bridge,"bytes-frag01").await.unwrap();assert_eq!(drain(&bridge,"bytes-frag01").await.unwrap(),expected);server.await.unwrap();
}

#[tokio::test]
async fn stream_401_402_json_status_and_body_are_readable_without_retry(){
    for status in [401,402]{let payload=json!({"error":"synthetic denied","code":"insufficient_balance","balanceMicros":7});let wanted=payload.clone();let mock=Mock::start(move|_|{let mut r=Reply::json(payload.clone());r.status=status;r}).await;let bridge=mock.bridge();assert_eq!(open(&bridge,"http-denied1").await.unwrap().status,status);assert_eq!(serde_json::from_slice::<Value>(&drain(&bridge,"http-denied1").await.unwrap()).unwrap(),wanted);assert_eq!(mock.incoming.lock().unwrap().len(),1);}
}

#[tokio::test]
async fn stream_cancel_drops_both_idle_and_pending_read_bodies_and_tcp(){
    for active in [false,true]{let listener=TcpListener::bind("127.0.0.1:0").await.unwrap();let origin=format!("http://{}",listener.local_addr().unwrap());let server=tokio::spawn(async move{let(mut socket,_)=listener.accept().await.unwrap();consume_whole_request(&mut socket).await;let mut buffer=[0u8;4096];socket.write_all(b"HTTP/1.1 200 OK\r\nContent-Type: application/x-ndjson\r\nContent-Length: 10000\r\nConnection: close\r\n\r\n").await.unwrap();socket.read(&mut buffer).await});let bridge=Arc::new(AccountService::new(Some(&origin),true).unwrap());open(&bridge,"cancel-stream1").await.unwrap();let reader=if active{let b=Arc::clone(&bridge);let task=tokio::spawn(async move{b.stream_read("cancel-stream1".into()).await});until_reading(&bridge,"cancel-stream1").await;Some(task)}else{None};bridge.cancel("cancel-stream1").unwrap();if let Some(reader)=reader{assert_eq!(reader.await.unwrap().unwrap_err().status,499);}let closed=tokio::time::timeout(Duration::from_secs(2),server).await.expect("dropping idle/read response must close socket").unwrap();assert!(matches!(closed,Ok(0))||closed.is_err());assert!(bridge.state.lock().unwrap().streams.is_empty());}
}

#[tokio::test]
async fn streams_share_original_session_and_signout_cancels_all_stream_handles(){
    let gate=Arc::new(Notify::new());let g=Arc::clone(&gate);let mock=Mock::start(move|request|{if request.path=="/api/auth/sign-in/username"{let mut r=Reply::json(json!({"user":{"id":"shared"}}));r.headers.push(("Set-Cookie","session=ORIGINAL-SYNTHETIC; Path=/; HttpOnly".into()));r}else if request.path=="/api/assist/v2"{let mut r=Reply::json(json!({"event":"partial"}));r.mime="application/x-ndjson";r.gate=Some(Arc::clone(&g));r}else{Reply::json(json!({"success":true}))}}).await;let bridge=mock.bridge();call(&bridge,"/api/auth/sign-in/username","POST",Some("{}"),"shared-login1").await;open(&bridge,"shared-stream1").await.unwrap();assert!(mock.incoming.lock().unwrap().last().unwrap().headers["cookie"].contains("ORIGINAL-SYNTHETIC"));call(&bridge,"/api/auth/sign-out","POST",Some("{}"),"shared-logout").await;assert_eq!(bridge.stream_read("shared-stream1".into()).await.unwrap_err().status,499);call(&bridge,"/api/account","GET",None,"shared-after1").await;assert!(!mock.incoming.lock().unwrap().last().unwrap().headers.contains_key("cookie"));gate.notify_one();
}

#[tokio::test]
async fn stream_limits_reject_extra_open_bytes_untrusted_fields_and_pre_cancelled_requests(){
    let gate=Arc::new(Notify::new());let g=Arc::clone(&gate);let mock=Mock::start(move|_|{let mut r=Reply::json(json!({"synthetic":true}));r.gate=Some(Arc::clone(&g));r}).await;let mut bridge=mock.bridge();bridge.stream_limits.max_streams=1;open(&bridge,"limit-stream1").await.unwrap();assert_eq!(open(&bridge,"limit-stream2").await.unwrap_err().status,429);bridge.cancel("limit-stream1").unwrap();bridge.cancel("before-stream1").unwrap();assert_eq!(open(&bridge,"before-stream1").await.unwrap_err().status,499);
    let mut body=String::from("{\"padding\":\"");body.push_str(&"x".repeat(26_000_000));body.push_str("\"}");assert_eq!(bridge.stream_open("/api/assist/v2".into(),"POST".into(),Some(Zeroizing::new(body)),"too-large-ai1".into()).await.unwrap_err().status,413);
    assert_eq!(bridge.stream_open("/api/assist/v2".into(),"POST".into(),Some(Zeroizing::new("{\"owner\":\"forged\",\"usage\":{}}".into())),"owner-spoof1".into()).await.unwrap_err().status,400);assert_eq!(mock.incoming.lock().unwrap().len(),1);gate.notify_one();
    let mock=Mock::start(|_|Reply::json(json!({"large":"synthetic"}))).await;let mut bridge=mock.bridge();bridge.stream_limits.max_bytes=4;open(&bridge,"reply-limit1").await.unwrap();assert_eq!(bridge.stream_read("reply-limit1".into()).await.unwrap_err().status,413);assert!(bridge.state.lock().unwrap().streams.is_empty());
}

#[tokio::test]
async fn no_pull_idle_watchdog_releases_native_body_and_returns_timeout(){
    let gate=Arc::new(Notify::new());let g=Arc::clone(&gate);let mock=Mock::start(move|_|{let mut r=Reply::json(json!({}));r.gate=Some(Arc::clone(&g));r}).await;let mut bridge=mock.bridge();bridge.stream_limits.idle=Duration::from_millis(25);open(&bridge,"idle-stream1").await.unwrap();tokio::time::timeout(Duration::from_secs(2),async{loop{if bridge.state.lock().unwrap().streams.is_empty(){break;}tokio::time::sleep(Duration::from_millis(10)).await;}}).await.expect("idle watchdog must release body even when no reads occur");assert_eq!(bridge.stream_read("idle-stream1".into()).await.unwrap_err().status,408);gate.notify_one();
}

#[tokio::test]
async fn stream_request_overrides_short_account_client_timeout_but_keeps_read_idle_limit(){
    let gate=Arc::new(Notify::new());let g=Arc::clone(&gate);let mock=Mock::start(move|_|{let mut r=Reply::json(json!({"longer":"than account timeout"}));r.gate=Some(Arc::clone(&g));r}).await;let mut bridge=mock.bridge();bridge.stream_limits.idle=Duration::from_millis(300);bridge.stream_limits.lifetime=Duration::from_secs(1);bridge.state.lock().unwrap().client=Client::builder().timeout(Duration::from_millis(5)).redirect(Policy::none()).retry(reqwest::retry::never()).no_proxy().build().unwrap();open(&bridge,"long-stream1").await.unwrap();tokio::spawn(async move{tokio::time::sleep(Duration::from_millis(30)).await;gate.notify_one();});assert!(!drain(&bridge,"long-stream1").await.unwrap().is_empty());
}

#[tokio::test]
async fn stalled_network_read_hits_idle_timeout_and_cleans_the_stream(){
    let gate=Arc::new(Notify::new());let g=Arc::clone(&gate);let mock=Mock::start(move|_|{let mut r=Reply::json(json!({}));r.gate=Some(Arc::clone(&g));r}).await;let mut bridge=mock.bridge();bridge.stream_limits.idle=Duration::from_millis(40);open(&bridge,"stall-stream1").await.unwrap();let error=tokio::time::timeout(Duration::from_secs(1),bridge.stream_read("stall-stream1".into())).await.unwrap().unwrap_err();assert_eq!(error.status,408);assert!(bridge.state.lock().unwrap().streams.is_empty());gate.notify_one();
}

#[tokio::test]
async fn continuous_pulls_cannot_extend_maximum_stream_lifetime(){
    let listener=TcpListener::bind("127.0.0.1:0").await.unwrap();let origin=format!("http://{}",listener.local_addr().unwrap());let server=tokio::spawn(async move{let(mut socket,_)=listener.accept().await.unwrap();consume_whole_request(&mut socket).await;socket.write_all(b"HTTP/1.1 200 OK\r\nContent-Type: application/x-ndjson\r\nTransfer-Encoding: chunked\r\nConnection: close\r\n\r\n").await.unwrap();for _ in 0..100{if socket.write_all(b"1\r\nx\r\n").await.is_err(){return;}tokio::time::sleep(Duration::from_millis(5)).await;}});
    let mut bridge=AccountService::new(Some(&origin),true).unwrap();bridge.stream_limits.idle=Duration::from_millis(300);bridge.stream_limits.lifetime=Duration::from_millis(55);open(&bridge,"max-lifetime1").await.unwrap();let mut bytes=0;let error=loop{match bridge.stream_read("max-lifetime1".into()).await{Ok(part)=>{assert!(!part.done);bytes+=part.chunk.unwrap().len();},Err(error)=>break error}};assert!(bytes>0);assert_eq!(error.status,408);assert!(bridge.state.lock().unwrap().streams.is_empty());server.abort();
}

#[tokio::test]
async fn stream_redirects_and_unlisted_ai_paths_never_launch_extra_requests(){
    let mock=Mock::start(|_|{let mut r=Reply::json(json!({}));r.status=302;r.headers.push(("Location","/api/wallet".into()));r}).await;let bridge=mock.bridge();let error=bridge.stream_open("/api/assist/v2?mode=x".into(),"POST".into(),Some(Zeroizing::new("{}".into())),"wrongpath-ai1".into()).await.unwrap_err();assert_eq!(error.status,400);assert!(mock.incoming.lock().unwrap().is_empty());assert_eq!(open(&bridge,"redirect-ai1").await.unwrap_err().status,502);assert_eq!(mock.incoming.lock().unwrap().len(),1);assert!(bridge.state.lock().unwrap().streams.is_empty());
}

#[tokio::test]
async fn cancel_or_signout_between_network_eof_and_commit_cannot_report_done_or_delete_reused_id(){
    for signout in [false,true]{
        let mock=Mock::start(|request|{let mut reply=Reply::json(json!({"success":true}));if request.path=="/api/assist/v2"{reply.mime="application/vnd.transight.nearby+ndjson; charset=utf-8";reply.body.clear();}reply}).await;
        let bridge=Arc::new(mock.bridge());let arrived=Arc::new(Notify::new());let resume=Arc::new(Notify::new());*bridge.eof_pause.lock().unwrap()=Some((Arc::clone(&arrived),Arc::clone(&resume)));
        open(&bridge,"eof-race-0001").await.unwrap();let b=Arc::clone(&bridge);let reader=tokio::spawn(async move{b.stream_read("eof-race-0001".into()).await});arrived.notified().await;
        if signout{assert_eq!(call(&bridge,"/api/auth/sign-out","POST",Some("{}"),"eof-logout01").await.status,200);}else{assert!(bridge.cancel("eof-race-0001").unwrap().cancelled);}
        // The same ID now belongs to a fresh response. The old EOF must neither
        // claim successful completion nor clear this newer nonce's slot.
        open(&bridge,"eof-race-0001").await.unwrap();resume.notify_one();assert_eq!(reader.await.unwrap().unwrap_err().status,499);assert!(bridge.state.lock().unwrap().streams.contains_key("eof-race-0001"));assert!(bridge.stream_read("eof-race-0001".into()).await.unwrap().done);
    }
}

#[tokio::test]
async fn original_provider_settings_methods_tests_and_public_metadata_are_preserved(){
    let metadata=json!({"connection":{"source":"custom","configured":true,"hasKey":true,"keyHint":"configured","baseUrl":"https://vendor.example.invalid/v1/chat/completions","model":"original-model","visionModel":"original-vision","revision":"original-revision","service":"generic","webSearch":false,"searchProtocol":"none"},"profiles":[{"source":"custom","hasKey":true,"service":"generic","revision":"saved-revision"}],"connected":true,"search":{"status":"disabled","message":"original-search"},"vision":{"status":"available","message":"original-vision"}});let expected=metadata.clone();
    let mock=Mock::start(move|_|Reply::json(metadata.clone())).await;let bridge=mock.bridge();let custom="{\"source\":\"custom\",\"baseUrl\":\"https://vendor.example.invalid/v1\",\"model\":\"original-model\",\"apiKey\":\"SYNTHETIC-PROVIDER-KEY\"}";
    let operations=[("GET","/api/analysis/provider",None),("PATCH","/api/analysis/provider",Some(custom)),("PUT","/api/analysis/provider",Some(custom)),("POST","/api/analysis/provider",Some("{\"source\":\"platform\",\"test\":\"connection\"}")),("POST","/api/analysis/provider",Some("{\"source\":\"platform\",\"test\":\"search\"}")),("POST","/api/analysis/provider",Some("{\"source\":\"platform\",\"test\":\"vision\"}")),("DELETE","/api/analysis/provider",None),("DELETE","/api/analysis/provider?scope=all",None)];
    for(index,(method,path,body))in operations.iter().enumerate(){let response=call(&bridge,path,method,*body,&format!("provider-op-{index}")).await;assert_eq!(response.status,200);assert_eq!(serde_json::from_str::<Value>(&response.body).unwrap(),expected);assert!(!response.body.contains("SYNTHETIC-PROVIDER-KEY"));}
    let requests=mock.incoming.lock().unwrap();assert_eq!(requests.len(),operations.len());for(request,(method,path,body))in requests.iter().zip(operations){assert_eq!(request.method,method);assert_eq!(request.path,path);assert_eq!(request.body,body.unwrap_or(""));assert_eq!(request.headers.get("origin"),Some(&mock.origin));assert!(!request.headers.contains_key("authorization"));assert!(!request.headers.contains_key("x-reading-owner"));}
}

#[tokio::test]
async fn provider_query_exception_and_eight_thousand_byte_limit_are_exact(){
    let mock=Mock::start(|_|Reply::json(json!({"profile":{"revision":"safe"}}))).await;let bridge=mock.bridge();
    for(method,path,body)in[("GET","/api/analysis/provider?scope=all",None),("POST","/api/analysis/provider?scope=all",Some("{}")),("PUT","/api/analysis/provider?scope=all",Some("{}")),("DELETE","/api/analysis/provider?scope=all&extra=x",None),("DELETE","/api/analysis/provider?scope=ALL",None),("DELETE","/api/analysis/provider?%73cope=all",None),("DELETE","/api/analysis/provider/test",None),("DELETE","/api/analysis/provider",Some("{}"))]{assert_eq!(call(&bridge,path,method,body,"denied-provider1").await.status,400);}
    let wide=json!({"padding":"字".repeat(3000)}).to_string();assert!(wide.encode_utf16().count()<8000);assert!(wide.len()>8000);assert_eq!(call(&bridge,"/api/analysis/provider","PATCH",Some(&wide),"unicode-bytecap1").await.status,413);
    let prefix="{\"padding\":\"";let suffix="\"}";let exact=format!("{prefix}{}{suffix}","x".repeat(8000-prefix.len()-suffix.len()));assert_eq!(exact.len(),8000);assert_eq!(call(&bridge,"/api/analysis/provider","PUT",Some(&exact),"exact-bytecap01").await.status,200);let over=exact.replace("\"}","x\"}");assert_eq!(over.len(),8001);assert_eq!(call(&bridge,"/api/analysis/provider","PUT",Some(&over),"over-bytecap001").await.status,413);assert_eq!(mock.incoming.lock().unwrap().len(),1);
}

#[tokio::test]
async fn provider_capability_test_can_finish_past_short_account_timeout_without_retry(){
    let gate=Arc::new(Notify::new());let g=Arc::clone(&gate);let mock=Mock::start(move|_|{let mut response=Reply::json(json!({"connected":true,"model":"original-platform-model"}));response.gate=Some(Arc::clone(&g));response}).await;let bridge=mock.bridge();bridge.state.lock().unwrap().client=Client::builder().timeout(Duration::from_millis(5)).redirect(Policy::none()).retry(reqwest::retry::never()).no_proxy().build().unwrap();tokio::spawn(async move{tokio::time::sleep(Duration::from_millis(30)).await;gate.notify_one();});let response=call(&bridge,"/api/analysis/provider","POST",Some("{\"source\":\"platform\",\"test\":\"connection\"}"),"probe-timeout01").await;assert_eq!(response.status,200);assert_eq!(mock.incoming.lock().unwrap().len(),1);
}

#[tokio::test]
async fn cancelling_provider_test_keeps_existing_session_and_signout_still_isolates_it(){
    let gate=Arc::new(Notify::new());let sent=Arc::new(Notify::new());let(g,s)=(Arc::clone(&gate),Arc::clone(&sent));let mock=Mock::start(move|request|{if request.path=="/api/auth/sign-in/username"{let mut reply=Reply::json(json!({"user":{"id":"provider-owner"}}));reply.headers.push(("Set-Cookie","session=PROVIDER-OWNER-SYNTHETIC; Path=/; HttpOnly".into()));reply}else if request.path=="/api/analysis/provider"&&request.method=="POST"{let mut reply=Reply::json(json!({"connected":true}));reply.gate=Some(Arc::clone(&g));reply.headers_sent=Some(Arc::clone(&s));reply}else{Reply::json(json!({"connection":{"source":"platform","hasKey":true}}))}}).await;let bridge=Arc::new(mock.bridge());assert_eq!(call(&bridge,"/api/auth/sign-in/username","POST",Some("{}"),"provider-signin1").await.status,200);let b=Arc::clone(&bridge);let testing=tokio::spawn(async move{call(&b,"/api/analysis/provider","POST",Some("{\"source\":\"platform\",\"test\":\"vision\"}"),"provider-cancel1").await});sent.notified().await;bridge.cancel("provider-cancel1").unwrap();assert_eq!(testing.await.unwrap().status,499);call(&bridge,"/api/analysis/provider","GET",None,"provider-after1").await;assert!(mock.incoming.lock().unwrap().last().unwrap().headers["cookie"].contains("PROVIDER-OWNER-SYNTHETIC"));call(&bridge,"/api/auth/sign-out","POST",Some("{}"),"provider-exit01").await;call(&bridge,"/api/analysis/provider","GET",None,"provider-after2").await;assert!(!mock.incoming.lock().unwrap().last().unwrap().headers.contains_key("cookie"));gate.notify_one();
}

#[tokio::test]
async fn provider_mutations_do_not_follow_redirects_or_add_provider_calls(){
    let mock=Mock::start(|_|{let mut reply=Reply::json(json!({}));reply.status=302;reply.headers.push(("Location","https://untrusted-vendor.invalid/test".into()));reply}).await;let bridge=mock.bridge();assert_eq!(call(&bridge,"/api/analysis/provider","POST",Some("{\"source\":\"platform\",\"test\":\"search\"}"),"provider-redir1").await.status,502);assert_eq!(mock.incoming.lock().unwrap().len(),1);
}

#[tokio::test]
async fn recharge_preview_query_is_exact_read_only_and_reaches_only_fixed_origin() {
    let quote=json!({"amount":1_000_000,"fee_policy_version":"8%-v1","fee_basis_points":800,"fee_amount":80_000,"net_amount":920_000});let expected=quote.clone();
    let mock=Mock::start(move|request|{assert_eq!(request.path,"/api/wallet/recharge-preview?amountMicros=1000000");assert_eq!(request.method,"GET");assert!(request.body.is_empty());Reply::json(quote.clone())}).await;
    let bridge=mock.bridge();
    let response=call(&bridge,"/api/wallet/recharge-preview?amountMicros=1000000","GET",None,"quote-valid-01").await;
    assert_eq!(response.status,200);assert_eq!(serde_json::from_str::<Value>(&response.body).unwrap(),expected);
    for (index,path) in [
        "/api/wallet/recharge-preview", "/api/wallet/recharge-preview?amountMicros=0", "/api/wallet/recharge-preview?amountMicros=010000", "/api/wallet/recharge-preview?amountMicros=10001", "/api/wallet/recharge-preview?amountMicros=1000000010000",
        "/api/wallet/recharge-preview?amountMicros=+10000", "/api/wallet/recharge-preview?amountMicros=1e6", "/api/wallet/recharge-preview?amountMicros=１００００", "/api/wallet/recharge-preview?amountMicros=%31%30%30%30%30",
        "/api/wallet/recharge-preview?amountMicros=10000&amountMicros=20000", "/api/wallet/recharge-preview?amountMicros=10000&extra=1", "/api/wallet/recharge-preview?extra=1&amountMicros=10000", "/api/wallet/recharge-preview?amountMicros=10000#x",
        "/api/wallet/../wallet/recharge-preview?amountMicros=10000", "/api/wallet/%72echarge-preview?amountMicros=10000", "/api/wallet/recharge-preview/?amountMicros=10000", "https://evil.invalid/api/wallet/recharge-preview?amountMicros=10000",
    ].iter().enumerate() {assert!(allowed_path(path,"GET").is_none(),"{path}");assert_eq!(call(&bridge,path,"GET",None,&format!("quote-bad-{index:03}")).await.status,400,"{path}");}
    for method in ["POST","PUT","PATCH","DELETE","HEAD"] {assert_eq!(call(&bridge,"/api/wallet/recharge-preview?amountMicros=1000000",method,None,&format!("quote-method-{method}")).await.status,400);}
    assert_eq!(call(&bridge,"/api/wallet/recharge-preview?amountMicros=1000000","GET",Some("{}"),"quote-body-0001").await.status,400);
    assert_eq!(mock.incoming.lock().unwrap().len(),1);
    for value in ["10000","1000000000000"] {assert!(allowed_path(&format!("/api/wallet/recharge-preview?amountMicros={value}"),"GET").is_some());}
}
#[test]
fn local_clear_works_unconfigured_and_never_needs_a_server() {
    let bridge = AccountService::new(None, false).unwrap();
    let generation = bridge.state.lock().unwrap().generation;
    assert!(bridge.clear_local_session().unwrap());
    assert_eq!(bridge.state.lock().unwrap().generation, generation + 1);
    assert!(!bridge.status().configured);
}
#[tokio::test]
async fn local_clear_retires_cookie_without_signout_request() {
    let mock = Mock::start(|request| {if request.path == "/api/auth/sign-in/username" {let mut reply = Reply::json(json!({"user":{"id":"synthetic-local-clear"}}));reply.headers.push(("Set-Cookie", "session=SYNTHETIC-LOCAL-CLEAR; Path=/; HttpOnly".into()));reply} else {Reply::json(json!({"ok":true}))}}).await;
    let bridge = mock.bridge();
    assert_eq!(call(&bridge,"/api/auth/sign-in/username","POST",Some("{}"),"local-clear-login").await.status,200);
    assert!(bridge.clear_local_session().unwrap());
    assert_eq!(mock.incoming.lock().unwrap().len(),1);
    assert_eq!(call(&bridge,"/api/account","GET",None,"local-clear-after").await.status,200);
    assert!(!mock.incoming.lock().unwrap().last().unwrap().headers.contains_key("cookie"));
}
#[tokio::test]
async fn local_clear_cancels_late_login_after_cookie_headers() {
    let sent=Arc::new(Notify::new());let gate=Arc::new(Notify::new());let s=Arc::clone(&sent);let g=Arc::clone(&gate);
    let mock=Mock::start(move|request|{if request.path=="/api/auth/sign-in/username"{let mut reply=Reply::json(json!({"user":{"id":"synthetic-late"}}));reply.headers.push(("Set-Cookie","session=SYNTHETIC-LATE; Path=/; HttpOnly".into()));reply.headers_sent=Some(Arc::clone(&s));reply.gate=Some(Arc::clone(&g));reply}else{Reply::json(json!({"ok":true}))}}).await;
    let bridge=Arc::new(mock.bridge());let b=Arc::clone(&bridge);let login=tokio::spawn(async move{call(&b,"/api/auth/sign-in/username","POST",Some("{}"),"local-clear-pending").await});
    sent.notified().await;assert!(bridge.clear_local_session().unwrap());gate.notify_one();assert_eq!(login.await.unwrap().status,499);
    assert_eq!(call(&bridge,"/api/account","GET",None,"local-clear-no-cookie").await.status,200);
    assert!(!mock.incoming.lock().unwrap().last().unwrap().headers.contains_key("cookie"));
    assert!(!mock.incoming.lock().unwrap().iter().any(|r|r.path=="/api/auth/sign-out"));
}

#[tokio::test]
async fn quota_search_and_revoke_are_limited_to_the_expected_routes() {
    let search = "/api/admin/accounts?q=%E8%AF%BB%E8%80%85+100%25&page=2";
    let revoke = "/api/admin/accounts/reader-1/revoke";
    let mock = Mock::start(|_| Reply::json(json!({"ok":true,"balanceMicros":4,"heldMicros":2,"availableMicros":2}))).await;
    let bridge = mock.bridge();
    assert_eq!(call(&bridge,search,"GET",None,"quota-search-01").await.status,200);
    let body = r#"{"amountMicros":3,"reason":"synthetic","idempotencyKey":"revoke-00001"}"#;
    assert_eq!(call(&bridge,revoke,"POST",Some(body),"quota-revoke-01").await.status,200);
    for bad in [
        "/api/admin/accounts?q=one&q=two",
        "/api/admin/accounts?q=%FF",
        "/api/admin/accounts?q=%",
        "/api/admin/accounts?q=%0A",
        "/api/admin/accounts?q=x&extra=y",
        "/api/admin/accounts?page=01",
        "/api/admin/accounts?page=1000000",
        "/api/admin/accounts?q=one#two",
        "/api/admin/accounts?q=one/two",
        "/api/admin/accounts/reader%2Fother/revoke",
        "/api/admin/accounts/../revoke",
    ] {
        assert!(allowed_path(bad,"GET").is_none(),"{bad}");
        assert!(allowed_path(bad,"POST").is_none(),"{bad}");
    }
    assert!(allowed_path(revoke,"GET").is_none());
    assert!(allowed_path(search,"POST").is_none());
    let seen = mock.incoming.lock().unwrap();
    assert_eq!(seen.len(),2);
    assert_eq!(seen[0].path,search);
    assert_eq!(seen[1].path,revoke);
    assert_eq!(seen[1].body,body);
}

#[tokio::test]
async fn password_reset_signal_and_receipt_survive_the_native_bridge() {
    let mock = Mock::start(|request| match request.path.as_str() {
        "/api/auth/sign-in/username" => Reply::json(json!({
            "errorCode":"password_change_required", "error":"请设置新密码。", "token":"internal"
        })),
        "/api/auth/complete-password-reset" => Reply::json(json!({"ok":true, "token":"internal"})),
        "/api/admin/accounts/reader-1/reset-password" => Reply::json(json!({
            "temporaryPassword":"synthetic-temporary-only", "expiresAt":12345
        })),
        _ => Reply::json(json!({"status":"closed"})),
    }).await;
    let bridge = mock.bridge();
    let paths = [
        ("/api/auth/sign-in/username", json!({"errorCode":"password_change_required","error":"请设置新密码。"})),
        ("/api/auth/complete-password-reset", json!({"ok":true})),
        ("/api/admin/accounts/reader-1/reset-password", json!({"temporaryPassword":"synthetic-temporary-only","expiresAt":12345})),
        ("/api/admin/accounts/reader-1/close", json!({"status":"closed"})),
    ];
    for (index, (path, expected)) in paths.iter().enumerate() {
        assert!(allowed_path(path,"GET").is_none());
        let response = call(&bridge,path,"POST",Some("{}"),&format!("lifecycle-{index:02}")).await;
        assert_eq!(response.status,200);
        assert_eq!(serde_json::from_str::<Value>(&response.body).unwrap(), *expected);
    }
    assert!(allowed_path("/api/admin/accounts/a%2Fb/reset-password","POST").is_none());
    assert!(allowed_path("/api/admin/accounts/a/close?other=b","POST").is_none());
    assert!(allowed_path("/api/admin/accounts/a/delete","POST").is_none());
}
