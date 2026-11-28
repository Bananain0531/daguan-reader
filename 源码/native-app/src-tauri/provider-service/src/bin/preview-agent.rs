//! Development-only stdio bridge. No TCP listener, credential export or arbitrary commands.
use serde::Deserialize;
use serde_json::{json, Value};
use std::{collections::HashSet, sync::{Arc, Mutex, atomic::{AtomicUsize, Ordering}}};
use tokio::{io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader}, sync::mpsc, task::JoinSet};
use transight_provider_service::{self as provider, ProviderError};
use zeroize::Zeroizing;

const APP_ID: &str = "com.transight.reader.preview20261127";
const MAX_LINE: u64 = 7_100_000;
const MAX_ACTIVE: usize = 12;
const MAX_QUEUED_BYTES: usize = 16 * 1024 * 1024;
const CONTROL_HEADROOM: usize = 64 * 1024;

// Provider callbacks are synchronous. A small message-count queue cancelled
// healthy requests whenever streaming deltas arrived before stdout could drain.
// Bound serialized bytes instead, with reserved room for terminal errors/cancel.
struct OutputFrame { bytes: Vec<u8>, pending_bytes: Arc<AtomicUsize> }
impl Drop for OutputFrame {
    fn drop(&mut self) { self.pending_bytes.fetch_sub(self.bytes.len(), Ordering::Relaxed); }
}
#[derive(Clone)]
struct Output { tx: mpsc::UnboundedSender<OutputFrame>, pending_bytes: Arc<AtomicUsize> }
fn output_channel() -> (Output, mpsc::UnboundedReceiver<OutputFrame>) {
    let (tx,rx)=mpsc::unbounded_channel();
    (Output{tx,pending_bytes:Arc::new(AtomicUsize::new(0))},rx)
}
impl Output {
    fn enqueue(&self,value:Value,control:bool)->Result<(),ProviderError>{
        let mut bytes=serde_json::to_vec(&value).map_err(|_|ProviderError::InvalidRequest)?;
        bytes.push(b'\n');
        let limit=MAX_QUEUED_BYTES+if control{CONTROL_HEADROOM}else{0};
        if bytes.len()>MAX_QUEUED_BYTES{return Err(ProviderError::ResponseTooLarge)}
        self.pending_bytes.fetch_update(Ordering::Relaxed,Ordering::Relaxed,|used|used.checked_add(bytes.len()).filter(|total|*total<=limit))
            .map_err(|_|ProviderError::OutputBackpressure)?;
        self.tx.send(OutputFrame{bytes,pending_bytes:self.pending_bytes.clone()}).map_err(|_|ProviderError::Cancelled)
    }
    fn control(&self,value:Value)->Result<(),ProviderError>{self.enqueue(value,true)}
    async fn closed(&self){self.tx.closed().await;}
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Call { id: String, method: String, params: Value }
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct StatusParams { kind: String, model: Option<String> }
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct KindParams { kind: String }
#[derive(Deserialize)]
#[serde(deny_unknown_fields, rename_all="camelCase")]
struct LoginParams { kind: String, request_id: String }
#[derive(Deserialize)]
#[serde(deny_unknown_fields, rename_all="camelCase")]
struct RequestParams { request_id: String, body: Value }
#[derive(Deserialize)]
#[serde(deny_unknown_fields, rename_all="camelCase")]
struct CancelParams { request_id: String }
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct ProfileParams { profile: String }
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct KeyParams { profile: String, key: String }
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct EmptyParams {}

fn valid_id(id: &str) -> bool {
    !id.is_empty() && id.len() <= 100 && id.bytes().all(|c| c.is_ascii_alphanumeric() || b"_-".contains(&c))
}
fn valid_request_id(id: &str) -> bool {
    id.len() == 36 && id.bytes().enumerate().all(|(i,c)| if [8,13,18,23].contains(&i) {c == b'-'} else {c.is_ascii_hexdigit()})
}
fn agent(kind: &str) -> Result<(), ProviderError> {
    if matches!(kind,"codex"|"kimi") {Ok(())} else {Err(ProviderError::Forbidden)}
}
fn parse<T: serde::de::DeserializeOwned>(value: Value) -> Result<T, ProviderError> {
    serde_json::from_value(value).map_err(|_| ProviderError::InvalidRequest)
}
fn request_body(value: Value) -> Result<provider::CompletionRequest, ProviderError> {
    // The preview uses its own credential namespace. It never falls back to
    // installed-app keys, edition presets, or another CLI identity.
    if !value["connection"].is_null() {
        match value["connection"]["kind"].as_str() {
            Some(kind @ ("codex"|"kimi")) if value["connection"]["id"]==kind && value["connection"]["endpoint"]=="" => {},
            Some("openai") => { api_profile(value["connection"]["id"].as_str().ok_or(ProviderError::InvalidRequest)?)?; },
            _ => return Err(ProviderError::Forbidden),
        }
    }
    let body:provider::CompletionRequest=parse(value)?;
    Ok(body)
}
fn api_profile(profile:&str)->Result<String,ProviderError> {
    if matches!(profile,"codex"|"kimi") {return Err(ProviderError::Forbidden)}
    provider::profile_target(APP_ID,Some(profile))
}
fn emit(tx: &Output, id: &str, event: impl serde::Serialize) -> Result<(), ProviderError> {
    tx.enqueue(json!({"id":id,"event":event}),false)
}

async fn dispatch(call: Call, tx: &Output) -> Result<Value, ProviderError> {
    match call.method.as_str() {
        "key-status" => {
            let p:ProfileParams=parse(call.params)?;let target=api_profile(&p.profile)?;
            Ok(json!(provider::key_status(&target)?))
        },
        "key-save" => {
            let p:KeyParams=parse(call.params)?;let key=Zeroizing::new(p.key);let target=api_profile(&p.profile)?;
            provider::key_save(&target,key)?;Ok(Value::Null)
        },
        "key-remove" => {
            let p:ProfileParams=parse(call.params)?;let target=api_profile(&p.profile)?;
            provider::key_remove(&target)?;Ok(Value::Null)
        },
        "balance" => {
            let _:EmptyParams=parse(call.params)?;
            serde_json::to_value(provider::account_balance(APP_ID,None).await?).map_err(|_|ProviderError::Unavailable)
        },
        "agent-status" => {
            let p: StatusParams = parse(call.params)?; agent(&p.kind)?;
            if p.model.as_ref().is_some_and(|m| m.is_empty() || m.len()>120 || !m.bytes().all(|c| c.is_ascii_alphanumeric() || b"._:/+@-".contains(&c))) {return Err(ProviderError::InvalidRequest)}
            serde_json::to_value(provider::agent_status(APP_ID, &p.kind, p.model.as_deref()).await?).map_err(|_| ProviderError::Unavailable)
        },
        "agent-login" => {
            let p: LoginParams = parse(call.params)?; agent(&p.kind)?;
            if !valid_request_id(&p.request_id) {return Err(ProviderError::InvalidRequest)}
            let result = provider::agent_login(APP_ID, &p.kind, p.request_id, |event| emit(tx,&call.id,event)).await;
            emit(tx,&call.id,provider::LoginEvent::Finished{error:result.err()})?;
            result.map(|_| Value::Null)
        },
        "agent-logout" => {
            let p: KindParams = parse(call.params)?; agent(&p.kind)?;
            provider::agent_logout(APP_ID,&p.kind).await?; Ok(Value::Null)
        },
        "web-request" => {
            let p: RequestParams = parse(call.params)?;
            if !valid_request_id(&p.request_id) {return Err(ProviderError::InvalidRequest)}
            let body:provider::WebRequest=parse(p.body)?;
            serde_json::to_value(provider::web_request(p.request_id,body).await?).map_err(|_|ProviderError::Unavailable)
        },
        "request" => {
            let p: RequestParams = parse(call.params)?;
            if !valid_request_id(&p.request_id) {return Err(ProviderError::InvalidRequest)}
            let body = request_body(p.body)?;
            let result = provider::request(APP_ID,p.request_id,body,None,|event| emit(tx,&call.id,event)).await;
            tx.control(json!({"id":call.id,"event":provider::ProviderEvent::Finished{error:result.err()}}))?;
            result.map(|_| Value::Null)
        },
        "cancel" => {
            let p: CancelParams = parse(call.params)?;
            if !valid_request_id(&p.request_id) {return Err(ProviderError::InvalidRequest)}
            provider::cancel(&p.request_id); Ok(Value::Null)
        },
        _ => Err(ProviderError::Forbidden),
    }
}

#[tokio::main(flavor="current_thread")]
async fn main() {
    let (tx, mut rx) = output_channel();
    let writer = tokio::spawn(async move {
        let mut out = tokio::io::stdout();
        while let Some(frame) = rx.recv().await {
            if out.write_all(&frame.bytes).await.is_err() || out.flush().await.is_err() {break}
        }
    });
    let mut reader = BufReader::new(tokio::io::stdin());
    let active = Arc::new(Mutex::new(HashSet::<String>::new()));
    let mut tasks = JoinSet::new();
    loop {
        let mut line = Vec::new();
        let mut limited = (&mut reader).take(MAX_LINE+1);
        let read = tokio::select! {
            value = limited.read_until(b'\n', &mut line) => value,
            _ = tx.closed() => break,
        };
        if read.is_err() || matches!(read,Ok(0)) || line.len() as u64 > MAX_LINE {break}
        let call = match serde_json::from_slice::<Call>(&line) {
            Ok(call) if valid_id(&call.id) => call,
            _ => {if tx.control(json!({"id":null,"error":"invalid-request"})).is_err(){break} continue},
        };
        // Cancellation is always admitted, even while all generation slots are occupied.
        if call.method == "cancel" {
            let id=call.id.clone();
            let outcome=dispatch(call,&tx).await;
            let value=match outcome {Ok(result)=>json!({"id":id,"result":result}),Err(error)=>json!({"id":id,"error":error})};
            if tx.control(value).is_err(){break} continue;
        }
        let accepted = active.lock().map(|mut set| {
            if set.len()>=MAX_ACTIVE || set.contains(&call.id) {false} else {set.insert(call.id.clone());true}
        }).unwrap_or(false);
        if !accepted {if tx.control(json!({"id":call.id,"error":"busy"})).is_err(){break}continue}
        let tx=tx.clone(); let active=active.clone();
        tasks.spawn(async move {
            let id=call.id.clone();
            let value=match dispatch(call,&tx).await {Ok(result)=>json!({"id":id,"result":result}),Err(error)=>json!({"id":id,"error":error})};
            let _=tx.control(value);
            if let Ok(mut set)=active.lock(){set.remove(&id);}
        });
        while tasks.try_join_next().is_some() {}
    }
    // Dropping the running provider futures drops kill_on_drop CLI children.
    tasks.abort_all();
    while tasks.join_next().await.is_some() {}
    drop(tx);
    let _=writer.await;
}

#[cfg(test)]
mod tests {
    use super::*;
    #[tokio::test] async fn concurrent_delta_burst_does_not_cancel_provider_requests() {
        let(tx,mut rx)=output_channel();
        for index in 0..512 {
            let id=if index%2==0{"request-a"}else{"request-b"};
            emit(&tx,id,provider::ProviderEvent::Chunk{bytes:b"data: synthetic delta\n\n".to_vec()}).unwrap();
        }
        for index in 0..512 {
            let frame=rx.recv().await.unwrap();
            let value:Value=serde_json::from_slice(&frame.bytes).unwrap();
            assert_eq!(value["id"],if index%2==0{"request-a"}else{"request-b"});
        }
        assert_eq!(tx.pending_bytes.load(Ordering::Relaxed),0);
    }
    #[tokio::test] async fn stalled_stdout_is_byte_bounded_and_terminal_control_still_fits() {
        let(tx,mut rx)=output_channel();
        let payload="x".repeat(32*1024);
        loop {
            match emit(&tx,"slow",json!({"text":payload})) {
                Ok(())=>{},Err(ProviderError::OutputBackpressure)=>break,other=>panic!("Unexpected output outcome: {other:?}"),
            }
        }
        let queued=tx.pending_bytes.load(Ordering::Relaxed);
        assert!(queued<=MAX_QUEUED_BYTES);
        assert!(queued>MAX_QUEUED_BYTES-40*1024);
        tx.control(json!({"id":"slow","error":"output-backpressure"})).unwrap();
        tx.control(json!({"id":"cancel-other","result":null})).unwrap();
        assert!(tx.pending_bytes.load(Ordering::Relaxed)<=MAX_QUEUED_BYTES+CONTROL_HEADROOM);
        while let Ok(frame)=rx.try_recv(){drop(frame);}
        assert_eq!(tx.pending_bytes.load(Ordering::Relaxed),0);
        emit(&tx,"healthy-after-drain",json!({"text":"ok"})).unwrap();
        drop(rx);
        assert_eq!(tx.pending_bytes.load(Ordering::Relaxed),0);
        assert_eq!(emit(&tx,"closed",json!({"text":"ok"})),Err(ProviderError::Cancelled));
    }
    #[test] fn identifiers_cannot_be_shell_or_path_inputs() {
        assert!(valid_id("rpc-123_456")); assert!(!valid_id("../auth")); assert!(!valid_id("a\ncommand"));
        assert!(valid_request_id("12345678-abcd-4321-abcd-1234567890ab")); assert!(!valid_request_id("------------------------------------"));
    }
    #[test] fn scoped_api_profiles_and_no_other_cli_fallback() {
        assert!(agent("codex").is_ok()); assert!(agent("kimi").is_ok()); assert!(agent("claude").is_err());
        assert!(api_profile("../secret").is_err());assert!(api_profile("codex").is_err());
        assert_eq!(api_profile("deepseek").unwrap(),APP_ID);
        assert!(request_body(json!({"model":"deepseek-flash"})).is_err());
        assert!(request_body(json!({"connection":{"kind":"codex","id":"codex","endpoint":"https://other.test"}})).is_err());
        assert!(parse::<KindParams>(json!({"kind":"codex","appId":"other"})).is_err());
    }
    #[tokio::test] async fn unknown_methods_and_malformed_calls_are_rejected_without_provider() {
        let(tx,_rx)=output_channel();
        let call=Call{id:"t1".into(),method:"key-read".into(),params:json!({})};
        assert!(matches!(dispatch(call,&tx).await,Err(ProviderError::Forbidden)));
        let call=Call{id:"bad-profile".into(),method:"key-save".into(),params:json!({"profile":"../secret","key":"synthetic"})};
        assert!(matches!(dispatch(call,&tx).await,Err(ProviderError::InvalidRequest)));
        let call=Call{id:"t2".into(),method:"agent-login".into(),params:json!({"kind":"codex","requestId":"bad"})};
        assert!(matches!(dispatch(call,&tx).await,Err(ProviderError::InvalidRequest)));
    }
}
