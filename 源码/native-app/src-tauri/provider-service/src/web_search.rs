//! Keyless, fixed-origin public web retrieval; never delegates tools to a model.
use crate::{https_client_builder, ProviderError, RequestGuard, REQUESTS, REQUEST_TIMEOUT};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{collections::HashMap, sync::{LazyLock, Mutex, OnceLock}, time::{Duration, Instant, SystemTime, UNIX_EPOCH}};
use tokio::sync::Semaphore;
use tokio_util::sync::CancellationToken;

const ORIGIN: &str = "https://api.keenable.ai";
const TIMEOUT: Duration = Duration::from_secs(30);
const HIT_TTL: Duration = Duration::from_secs(86_400);
const MAX_BYTES: usize = 256_000;
static CLIENT: OnceLock<Result<reqwest::Client, ProviderError>> = OnceLock::new();
static HITS: LazyLock<Mutex<HashMap<String, Instant>>> = LazyLock::new(|| Mutex::new(HashMap::new()));
static ACTIVE: Semaphore = Semaphore::const_new(4);

#[derive(Deserialize)]
#[serde(tag="kind", rename_all="lowercase", deny_unknown_fields)]
pub enum WebRequest {
    Search { query: String, limit: Option<usize> },
    Read { url: String },
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all="camelCase")]
pub struct WebSource {
    pub id: String,
    pub title: String,
    pub url: String,
    pub snippet: String,
    #[serde(skip_serializing_if="Option::is_none")]
    pub content: Option<String>,
    pub fetched_at: u64,
    pub kind: &'static str,
    pub truncated: bool,
}
#[derive(Debug, Serialize)]
pub struct WebResult { pub query: String, pub sources: Vec<WebSource> }

fn trim_text(value: &str, max: usize) -> String {
    value.chars().filter(|c| !c.is_control() || matches!(c,'\n'|'\t')).take(max).collect::<String>().trim().to_owned()
}
fn public_url(value: &str) -> Option<String> {
    if value.len()>2048 || value.chars().any(char::is_control) {return None}
    let mut url=reqwest::Url::parse(value).ok()?;
    if !matches!(url.scheme(),"https"|"http") || !url.username().is_empty() || url.password().is_some() || url.port().is_some() {return None}
    let host=url.host_str()?.trim_end_matches('.').to_ascii_lowercase();
    if host.parse::<std::net::IpAddr>().is_ok() || host.starts_with('[') || !host.contains('.') || host.ends_with(".localhost") || host.ends_with(".local") || host.ends_with(".internal") || host.ends_with(".test") || host.ends_with(".invalid") || host.ends_with(".onion") || host.split('.').any(|part|part.is_empty()||part.starts_with('-')||part.ends_with('-')||!part.bytes().all(|c|c.is_ascii_alphanumeric()||c==b'-')) {return None}
    // URL parser canonicalizes alternative numeric forms (127.1, hex, decimal).
    if host.split('.').all(|part|part.bytes().all(|c|c.is_ascii_digit())) {return None}
    url.set_fragment(None);Some(url.to_string())
}
fn source_id(url: &str)->String {
    let hash=url.bytes().fold(0xcbf29ce484222325u64,|h,b|(h ^ b as u64).wrapping_mul(0x100000001b3));
    format!("web-{hash:016x}")
}
fn same_public_page(requested:&str,returned:&str)->bool {
    let (Ok(a),Ok(b))=(reqwest::Url::parse(requested),reqwest::Url::parse(returned))else{return false};
    let host=|url:&reqwest::Url|url.host_str().unwrap_or("").trim_start_matches("www.").to_owned();
    host(&a)==host(&b)&&a.path().trim_end_matches('/')==b.path().trim_end_matches('/')&&a.query()==b.query()&&(a.scheme()==b.scheme()||a.scheme()=="http"&&b.scheme()=="https")
}
fn now_ms()->u64 {SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_millis() as u64}
fn parse_results(value: Value, query: &str, limit: usize, requested: Option<&str>) -> Result<WebResult,ProviderError> {
    let rows=value.get("results").and_then(Value::as_array).ok_or(ProviderError::Unavailable)?;
    let mut sources=Vec::new();
    for row in rows.iter().take(10) {
        if row.get("error").is_some_and(|v|!v.is_null()) {continue}
        let Some(url)=row.get("url").and_then(Value::as_str).and_then(public_url) else {continue};
        // Accept only the hit itself or its www/trailing-slash canonical form,
        // never an unrelated redirect or a different page supplied by a model.
        if requested.is_some_and(|original|!same_public_page(original,&url)) {continue}
        if sources.iter().any(|source:&WebSource|source.url==url) {continue}
        let content=requested.map(|_|trim_text(row.get("content").and_then(Value::as_str).unwrap_or(""),8000));
        let snippet=trim_text(row.get("snippet").and_then(Value::as_str).unwrap_or(""),1800);
        if content.as_ref().is_some_and(|text|text.is_empty()) || requested.is_none() && snippet.is_empty() {continue}
        let title=trim_text(row.get("title").and_then(Value::as_str).unwrap_or(&url),300);
        sources.push(WebSource{id:source_id(&url),title,url,snippet,content,fetched_at:now_ms(),kind:if requested.is_some(){"page"}else{"search"},truncated:row.get("truncated").and_then(Value::as_bool).unwrap_or(false)});
        if sources.len()>=limit {break}
    }
    Ok(WebResult{query:query.into(),sources})
}
fn remember_hits(sources:&[WebSource])->Result<(),ProviderError> {
    let mut hits=HITS.lock().map_err(|_|ProviderError::Unavailable)?;
    hits.retain(|_,seen|seen.elapsed()<HIT_TTL);
    for source in sources {
        if hits.len()>=512 {if let Some(oldest)=hits.iter().min_by_key(|(_,seen)|**seen).map(|(key,_)|key.clone()){hits.remove(&oldest);}}
        hits.insert(source.url.clone(),Instant::now());
    }
    Ok(())
}
fn known_hit(url:&str)->bool {HITS.lock().is_ok_and(|hits|hits.get(url).is_some_and(|seen|seen.elapsed()<HIT_TTL))}
fn public_ip(ip:std::net::IpAddr)->bool {
    match ip {
        std::net::IpAddr::V4(ip)=>{
            let [a,b,_,_]=ip.octets();
            !ip.is_private()&&!ip.is_loopback()&&!ip.is_link_local()&&!ip.is_broadcast()&&!ip.is_documentation()&&!ip.is_unspecified()&&a!=0&&a<224&&!(a==100&&(64..=127).contains(&b))&&!(a==198&&(b==18||b==19))
        },
        std::net::IpAddr::V6(ip)=>{
            if let Some(v4)=ip.to_ipv4_mapped(){return public_ip(v4.into())}
            let s=ip.segments();s[0]&0xe000==0x2000&&!(s[0]==0x2001&&s[1]==0x0db8)
        },
    }
}
fn proxy_fake_ip(ip:std::net::IpAddr)->bool {
    matches!(ip,std::net::IpAddr::V4(v4) if v4.octets()[0]==198 && matches!(v4.octets()[1],18|19))
}
fn dns_answers(value:&Value,host:&str,kind:u16)->Result<Vec<std::net::IpAddr>,ProviderError> {
    if value["Status"]!=0 || value["TC"]==true || value["Question"][0]["type"]!=kind || value["Question"][0]["name"].as_str().map(|name|name.trim_end_matches('.'))!=Some(host){return Err(ProviderError::Forbidden)}
    let mut addresses=Vec::new();
    for record in value["Answer"].as_array().into_iter().flatten().take(64) {
        if record["type"]!=kind {continue}
        let ip=record["data"].as_str().and_then(|data|data.parse().ok()).ok_or(ProviderError::Forbidden)?;
        if !public_ip(ip){return Err(ProviderError::Forbidden)}addresses.push(ip);
    }
    Ok(addresses)
}
async fn verified_dns(host:&str,kind:u16)->Result<Vec<std::net::IpAddr>,ProviderError> {
    // Only the hostname from an existing hit is sent. Never relax the private-IP
    // check for a proxy's synthetic DNS answer; corroborate it over TLS instead.
    let mut url=reqwest::Url::parse("https://dns.google/resolve").map_err(|_|ProviderError::Unavailable)?;
    url.query_pairs_mut().append_pair("name",host).append_pair("type",&kind.to_string()).append_pair("edns_client_subnet","0.0.0.0/0");
    let mut response=client()?.get(url).timeout(Duration::from_secs(3)).send().await.map_err(|_|ProviderError::Unavailable)?;
    if !response.status().is_success(){return Err(ProviderError::Unavailable)}
    let mut bytes=Vec::new();while let Some(chunk)=response.chunk().await.map_err(|_|ProviderError::Interrupted)?{if bytes.len()+chunk.len()>16000{return Err(ProviderError::ResponseTooLarge)}bytes.extend_from_slice(&chunk);}
    let value:Value=serde_json::from_slice(&bytes).map_err(|_|ProviderError::Unavailable)?;
    dns_answers(&value,host,kind)
}
async fn verify_public_host(url:&str)->Result<(),ProviderError> {
    let parsed=reqwest::Url::parse(url).map_err(|_|ProviderError::InvalidRequest)?;
    let host=parsed.host_str().ok_or(ProviderError::InvalidRequest)?;
    let addresses=tokio::net::lookup_host((host,443)).await.map_err(|_|ProviderError::Unavailable)?.collect::<Vec<_>>();
    if addresses.is_empty(){return Err(ProviderError::Forbidden)}
    if addresses.iter().any(|address|!public_ip(address.ip())){
        // RFC 2544 fake-IP proxies are common on Windows. Other private or
        // loopback answers are still rejected immediately without a fallback.
        if addresses.iter().any(|address|!public_ip(address.ip())&&!proxy_fake_ip(address.ip())){return Err(ProviderError::Forbidden)}
        let (a,aaaa)=tokio::try_join!(verified_dns(host,1),verified_dns(host,28))?;
        if a.is_empty()&&aaaa.is_empty(){return Err(ProviderError::Forbidden)}
    }
    Ok(())
}
fn client()->Result<&'static reqwest::Client,ProviderError> {
    CLIENT.get_or_init(||https_client_builder().redirect(reqwest::redirect::Policy::none()).retry(reqwest::retry::never()).referer(false).connect_timeout(Duration::from_secs(4)).timeout(TIMEOUT).build().map_err(|_|ProviderError::Unavailable)).as_ref().map_err(|error|*error)
}
async fn post(path:&str,body:Value)->Result<Value,ProviderError> {
    // No key, cookies, user-agent credentials, configurable endpoint or direct page fetch.
    let mut response=client()?.post(format!("{ORIGIN}{path}")).header("Content-Type","application/json").header("X-Keenable-Title","Daguan Reader").body(body.to_string()).send().await.map_err(|e|if e.is_timeout(){ProviderError::Timeout}else{ProviderError::Unavailable})?;
    if !response.status().is_success() {return Err(ProviderError::Unavailable)}
    if response.content_length().is_some_and(|len|len>MAX_BYTES as u64){return Err(ProviderError::ResponseTooLarge)}
    let mut bytes=Vec::new();
    while let Some(chunk)=response.chunk().await.map_err(|_|ProviderError::Interrupted)? {
        if bytes.len()+chunk.len()>MAX_BYTES{return Err(ProviderError::ResponseTooLarge)}
        bytes.extend_from_slice(&chunk);
    }
    serde_json::from_slice(&bytes).map_err(|_|ProviderError::Unavailable)
}
async fn perform(request:WebRequest)->Result<WebResult,ProviderError> {
    let _permit=ACTIVE.acquire().await.map_err(|_|ProviderError::Unavailable)?;
    match request {
        WebRequest::Search{query,limit}=>{
            let query=query.trim();
            if query.is_empty()||query.chars().count()>256||query.chars().any(char::is_control)||query.contains("://")||query.starts_with("www."){return Err(ProviderError::InvalidRequest)}
            let limit=limit.unwrap_or(4);if !(1..=5).contains(&limit){return Err(ProviderError::InvalidRequest)}
            let raw=post("/v1/search/public",json!({"query":query,"max_results":limit,"snippet_max_length":1800,"mode":"realtime","disable_cards":true})).await?;
            let result=parse_results(raw,query,limit,None)?;remember_hits(&result.sources)?;Ok(result)
        },
        WebRequest::Read{url}=>{
            let url=public_url(&url).ok_or(ProviderError::InvalidRequest)?;
            if !known_hit(&url){return Err(ProviderError::Forbidden)}
            verify_public_host(&url).await?;
            let raw=post("/v1/fetch/public",json!({"urls":[url],"content":{"max_chars":8000}})).await?;
            parse_results(raw,&url,1,Some(&url))
        },
    }
}
pub async fn request(request_id:String, request:WebRequest)->Result<WebResult,ProviderError> {
    if request_id.len()!=36||!request_id.bytes().enumerate().all(|(i,c)|if [8,13,18,23].contains(&i){c==b'-'}else{c.is_ascii_hexdigit()}){return Err(ProviderError::InvalidRequest)}
    let cancel=CancellationToken::new();
    {
        let mut requests=REQUESTS.lock().map_err(|_|ProviderError::Unavailable)?;
        if requests.cancelled_before_start.remove(&request_id).is_some_and(|seen|seen.elapsed()<REQUEST_TIMEOUT){return Err(ProviderError::Cancelled)}
        if requests.active.len()>=20||requests.active.contains_key(&request_id){return Err(ProviderError::Busy)}
        requests.active.insert(request_id.clone(),cancel.clone());
    }
    let _guard=RequestGuard(request_id);
    tokio::select!{biased; _=cancel.cancelled()=>Err(ProviderError::Cancelled), result=tokio::time::timeout(TIMEOUT,perform(request))=>result.map_err(|_|ProviderError::Timeout)?}
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test] fn urls_exclude_private_and_non_web_targets() {
        for url in ["file:///C:/secret","http://127.0.0.1","http://0x7f000001","http://2130706433","http://127.1","https://[::1]/","https://localhost/","https://host.local/","https://a.internal/","https://u:p@example.org/","https://example.org:444/","https://example.org\n/"] {assert!(public_url(url).is_none(),"{url}")}
        assert_eq!(public_url("https://en.wikipedia.org/wiki/Hamlet#History"),Some("https://en.wikipedia.org/wiki/Hamlet".into()));
    }
    #[test] fn actual_snippets_only_bounded_and_deduplicated() {
        let result=parse_results(json!({"results":[{"url":"http://127.1","title":"bad","snippet":"x"},{"url":"https://example.org/a","title":"A","snippet":"real"},{"url":"https://example.org/a","title":"duplicate","snippet":"x"},{"url":"https://example.org/b","title":"no text"}]}),"topic",5,None).unwrap();
        assert_eq!(result.sources.len(),1);assert_eq!(result.sources[0].snippet,"real");assert_eq!(result.sources[0].kind,"search");assert!(result.sources[0].content.is_none());
        remember_hits(&result.sources).unwrap();assert!(known_hit("https://example.org/a"));assert!(!known_hit("https://example.org/not-a-hit"));
    }
    #[test] fn dns_result_must_be_public() {
        for ip in ["127.0.0.1","10.0.0.4","169.254.169.254","192.168.1.3","100.64.0.1","198.18.0.1","224.0.0.1","::1","::ffff:127.0.0.1","fc00::1","fe80::1","2001:db8::1"]{assert!(!public_ip(ip.parse().unwrap()),"{ip}")}
        assert!(public_ip("1.1.1.1".parse().unwrap()));assert!(public_ip("2606:4700::1111".parse().unwrap()));
    }
    #[test] fn proxy_dns_requires_an_independent_public_answer() {
        assert!(proxy_fake_ip("198.18.0.198".parse().unwrap()));assert!(!proxy_fake_ip("127.0.0.1".parse().unwrap()));
        let public=json!({"Status":0,"Question":[{"name":"example.org.","type":1}],"Answer":[{"type":1,"data":"93.184.215.14"}]});
        assert_eq!(dns_answers(&public,"example.org",1).unwrap().len(),1);
        assert!(dns_answers(&public,"different.org",1).is_err());
        let private=json!({"Status":0,"Question":[{"name":"example.org.","type":1}],"Answer":[{"type":1,"data":"127.0.0.1"}]});
        assert!(dns_answers(&private,"example.org",1).is_err());
        assert!(dns_answers(&json!({"Status":2}),"example.org",1).is_err());
    }
    #[test] fn fetch_errors_redirects_and_oversized_content() {
        let result=parse_results(json!({"results":[{"url":"https://example.org/b","content":"redirect"},{"url":"https://example.org/a","content":"must not appear","error":{"code":"blocked"}},{"url":"https://example.org/a","content":"中".repeat(9000),"truncated":true}]}),"url",1,Some("https://example.org/a")).unwrap();
        assert_eq!(result.sources.len(),1);assert_eq!(result.sources[0].content.as_ref().unwrap().chars().count(),8000);assert!(result.sources[0].truncated);
        assert!(parse_results(json!({"error":"fail"}),"q",4,None).is_err());
        assert!(same_public_page("https://folger.edu/work","https://www.folger.edu/work/"));
        assert!(!same_public_page("https://folger.edu/work","https://evil.example/work"));
        assert!(!same_public_page("https://folger.edu/work","https://folger.edu/admin"));
        assert!(!same_public_page("https://folger.edu/work","http://folger.edu/work"));
    }
    #[tokio::test] async fn cancellation_and_unseen_urls_never_reach_network() {
        let id="11111111-2222-4333-8444-555555555555";crate::cancel(id);
        assert!(matches!(request(id.into(),WebRequest::Search{query:"topic".into(),limit:Some(2)}).await,Err(ProviderError::Cancelled)));
        assert!(matches!(perform(WebRequest::Read{url:"https://example.org/unseen-42".into()}).await,Err(ProviderError::Forbidden)));
        assert!(matches!(perform(WebRequest::Search{query:"http://localhost".into(),limit:None}).await,Err(ProviderError::InvalidRequest)));
    }
}
