use super::*;

#[derive(Clone,Debug,Serialize)]
#[serde(rename_all="camelCase")]
pub struct StreamOpened {pub status:u16,pub content_type:String}
#[derive(Clone,Debug,Serialize)]
pub struct StreamRead {pub done:bool,#[serde(skip_serializing_if="Option::is_none")]pub chunk:Option<Vec<u8>>}

#[derive(Clone,Copy)]
pub(super) struct StreamLimits {pub max_streams:usize,pub max_bytes:usize,pub idle:Duration,pub lifetime:Duration}
impl Default for StreamLimits {fn default()->Self{Self{max_streams:8,max_bytes:128*1024*1024,idle:Duration::from_secs(60),lifetime:Duration::from_secs(30*60)}}}
pub(super) struct StreamSlot {
    pub nonce:u64,generation:u64,token:CancellationToken,response:Option<reqwest::Response>,pub(super) reading:bool,pub(super) bytes:usize,activity:Instant,opened:Instant,
}
struct StreamGuard {state:Arc<Mutex<SessionState>>,id:String,nonce:u64,armed:bool}
impl Drop for StreamGuard {fn drop(&mut self){if self.armed{if let Ok(mut state)=self.state.lock(){close_stream(&mut state,&self.id,self.nonce,Some(ServiceError::cancelled()));}}}}

pub(super) fn close_stream(state:&mut SessionState,id:&str,nonce:u64,error:Option<ServiceError>){
    if !state.streams.get(id).is_some_and(|slot|slot.nonce==nonce){return;}
    if let Some(slot)=state.streams.remove(id){slot.token.cancel();drop(slot);}
    if state.pending.get(id).is_some_and(|pending|pending.nonce==nonce){state.pending.remove(id);}
    state.closed_streams.retain(|_,(_,at)|at.elapsed()<Duration::from_secs(60));
    if let Some(error)=error{
        if state.closed_streams.len()>=256{if let Some(oldest)=state.closed_streams.iter().min_by_key(|(_,(_,at))|*at).map(|(key,_)|key.clone()){state.closed_streams.remove(&oldest);}}
        state.closed_streams.insert(id.to_owned(),(error,Instant::now()));
    }
}
fn expired()->ServiceError{ServiceError::new("stream_timeout","助读连接等待超时，请重新查询任务状态后决定是否重试。",408)}
fn terminal_error(state:&Arc<Mutex<SessionState>>,id:&str)->ServiceError{state.lock().ok().and_then(|state|state.closed_streams.get(id).filter(|(_,at)|at.elapsed()<Duration::from_secs(60)).map(|(error,_)|error.clone())).unwrap_or_else(ServiceError::cancelled)}
fn watchdog(state:Arc<Mutex<SessionState>>,id:String,nonce:u64,token:CancellationToken,limits:StreamLimits){
    tokio::spawn(async move{loop{
        let remaining={let Ok(mut locked)=state.lock()else{return;};let Some(slot)=locked.streams.get(&id)else{return;};if slot.nonce!=nonce{return;}
            let idle=limits.idle.checked_sub(slot.activity.elapsed());let total=limits.lifetime.checked_sub(slot.opened.elapsed());
            match(idle,total){(Some(idle),Some(total))=>idle.min(total),_=>{close_stream(&mut locked,&id,nonce,Some(expired()));return;}}
        };
        tokio::select!{biased;_=token.cancelled()=>return,_=tokio::time::sleep(remaining)=>{}}
    }});
}
fn validate_stream_body(body:Option<&str>)->Result<(),ServiceError>{
    let body=body.ok_or_else(||ServiceError::new("invalid_body","助读请求需要 JSON 对象。",400))?;
    if body.len()>26_000_000{return Err(ServiceError::new("body_too_large","助读请求超过原接口的大小上限。",413));}
    let parsed:Value=serde_json::from_str(body).map_err(|_|ServiceError::new("invalid_body","助读请求需要有效 JSON 对象。",400))?;
    let object=parsed.as_object().ok_or_else(||ServiceError::new("invalid_body","助读请求需要 JSON 对象。",400))?;
    for key in ["owner","ownerId","userId","usage","price","prices","chargedAmount","charged_amount","actualCost","actual_cost","balanceMicros","billing"]{
        if object.contains_key(key){return Err(ServiceError::new("untrusted_billing_fields","身份、用量和计费金额必须由原服务端核实。",400));}
    }
    Ok(())
}

impl AccountService {
    /// Opens only the original server's assist endpoint. HTTP error bodies are
    /// readable through the same pull channel; no response is collected here.
    pub async fn stream_open(&self,path:String,method:String,body:Option<Zeroizing<String>>,request_id:String)->Result<StreamOpened,ServiceError>{
        if !request_id_valid(&request_id){return Err(ServiceError::new("invalid_request_id","请求标识无效。",400));}
        if method!="POST"||path!="/api/assist/v2"{return Err(ServiceError::new("path_not_allowed","此助读流接口未开放。",400));}
        validate_stream_body(body.as_ref().map(|value|value.as_str()))?;
        let origin=self.origin.as_ref().ok_or_else(||ServiceError::new("service_not_configured","此 App 尚未配置独立账号服务，暂不能使用付费助读。",503))?;
        let(client,generation,token,nonce)={
            let mut state=self.state.lock().map_err(|_|ServiceError::unavailable())?;
            state.pre_cancelled.retain(|_,at|at.elapsed()<Duration::from_secs(60));
            if state.pre_cancelled.remove(&request_id).is_some(){return Err(ServiceError::cancelled());}
            if state.pending.contains_key(&request_id){return Err(ServiceError::new("duplicate_request_id","该请求正在处理中。",409));}
            if state.pending.len()>=64||state.streams.len()>=self.stream_limits.max_streams{return Err(ServiceError::new("too_many_streams","同时进行的助读请求较多，请稍后重试。",429));}
            state.next_nonce=state.next_nonce.checked_add(1).ok_or_else(ServiceError::unavailable)?;let nonce=state.next_nonce;let generation=state.generation;let token=CancellationToken::new();let now=Instant::now();
            state.closed_streams.remove(&request_id);
            state.pending.insert(request_id.clone(),Pending{token:token.clone(),clears_session_on_cancel:false,nonce});
            state.streams.insert(request_id.clone(),StreamSlot{nonce,generation,token:token.clone(),response:None,reading:true,bytes:0,activity:now,opened:now});
            (state.client.clone(),generation,token,nonce)
        };
        let mut guard=StreamGuard{state:Arc::clone(&self.state),id:request_id.clone(),nonce,armed:true};
        watchdog(Arc::clone(&self.state),request_id.clone(),nonce,token.clone(),self.stream_limits);
        let target=origin.join(&path).map_err(|_|ServiceError::unavailable())?;
        let request=client.post(target).header(header::ORIGIN,origin.origin().ascii_serialization())
            .header(header::CONTENT_TYPE,"application/json").header(header::ACCEPT,"application/vnd.transight.nearby+ndjson,application/x-ndjson,application/json")
            .timeout(self.stream_limits.lifetime).body(body.as_ref().map(|v|v.as_str().to_owned()).unwrap_or_default());
        let response=tokio::select!{biased;_=token.cancelled()=>return Err(terminal_error(&self.state,&request_id)),result=tokio::time::timeout(self.stream_limits.idle,request.send())=>result.map_err(|_|expired())?.map_err(|error|if error.is_timeout(){expired()}else{ServiceError::unavailable()})?};
        if response.status().is_redirection(){return Err(ServiceError::new("redirect_rejected","助读服务返回了不允许的重定向。",502));}
        let status=response.status().as_u16();let content_type=response.headers().get(header::CONTENT_TYPE).and_then(|v|v.to_str().ok()).unwrap_or("").to_owned();let media=content_type.split(';').next().unwrap_or("").trim();
        if content_type.len()>120||!(media.eq_ignore_ascii_case("application/vnd.transight.nearby+ndjson")||media.eq_ignore_ascii_case("application/x-ndjson")||media.eq_ignore_ascii_case("application/json")){return Err(ServiceError::new("invalid_service_response","助读服务未返回有效 JSON 流。",502));}
        {
            let mut state=self.state.lock().map_err(|_|ServiceError::unavailable())?;
            if state.generation!=generation||token.is_cancelled(){return Err(ServiceError::cancelled());}
            let slot=state.streams.get_mut(&request_id).filter(|slot|slot.nonce==nonce).ok_or_else(ServiceError::cancelled)?;
            slot.response=Some(response);slot.reading=false;slot.activity=Instant::now();
        }
        guard.armed=false;
        Ok(StreamOpened{status,content_type})
    }

    pub async fn stream_read(&self,request_id:String)->Result<StreamRead,ServiceError>{
        if !request_id_valid(&request_id){return Err(ServiceError::new("invalid_request_id","请求标识无效。",400));}
        let(mut response,token,generation,nonce,opened,total_bytes)={
            let mut state=self.state.lock().map_err(|_|ServiceError::unavailable())?;
            let current_generation=state.generation;
            if !state.streams.contains_key(&request_id){return Err(state.closed_streams.get(&request_id).filter(|(_,at)|at.elapsed()<Duration::from_secs(60)).map(|(error,_)|error.clone()).unwrap_or_else(||ServiceError::new("stream_not_found","助读连接已结束或不存在。",404)));}
            let slot=state.streams.get_mut(&request_id).unwrap();
            if slot.generation!=current_generation||slot.token.is_cancelled(){return Err(ServiceError::cancelled());}
            if slot.reading{return Err(ServiceError::new("concurrent_stream_read","同一助读连接不能并发读取。",409));}
            // Record both gaps between pulls and time waiting on the network.
            if slot.activity.elapsed()>=self.stream_limits.idle||slot.opened.elapsed()>=self.stream_limits.lifetime{let nonce=slot.nonce;close_stream(&mut state,&request_id,nonce,Some(expired()));return Err(expired());}
            let response=slot.response.take().ok_or_else(ServiceError::unavailable)?;slot.reading=true;slot.activity=Instant::now();
            (response,slot.token.clone(),slot.generation,slot.nonce,slot.opened,slot.bytes)
        };
        let mut guard=StreamGuard{state:Arc::clone(&self.state),id:request_id.clone(),nonce,armed:true};
        let remaining=self.stream_limits.lifetime.checked_sub(opened.elapsed()).ok_or_else(expired)?.min(self.stream_limits.idle);
        let chunk=tokio::select!{biased;_=token.cancelled()=>return Err(terminal_error(&self.state,&request_id)),result=tokio::time::timeout(remaining,response.chunk())=>result.map_err(|_|expired())?.map_err(|error|if error.is_timeout(){expired()}else{ServiceError::unavailable()})?};
        match chunk{
            None=>{
                #[cfg(test)]
                {
                    // One-shot deterministic test rendezvous exactly between
                    // network EOF and acquiring the session lock. Absent from
                    // normal builds and cannot be configured through IPC.
                    let pause=self.eof_pause.lock().unwrap().take();
                    if let Some((arrived,resume))=pause{arrived.notify_one();resume.notified().await;}
                }
                let mut state=self.state.lock().map_err(|_|ServiceError::unavailable())?;
                if state.generation!=generation||token.is_cancelled()||!state.streams.get(&request_id).is_some_and(|slot|slot.nonce==nonce){return Err(ServiceError::cancelled());}
                close_stream(&mut state,&request_id,nonce,None);guard.armed=false;Ok(StreamRead{done:true,chunk:None})
            }
            Some(chunk)=>{
                let next_size=total_bytes.checked_add(chunk.len()).ok_or_else(||ServiceError::new("response_too_large","助读流超过读取上限。",413))?;
                if next_size>self.stream_limits.max_bytes{return Err(ServiceError::new("response_too_large","助读流超过读取上限。",413));}
                let mut state=self.state.lock().map_err(|_|ServiceError::unavailable())?;
                if state.generation!=generation||token.is_cancelled(){return Err(ServiceError::cancelled());}
                let slot=state.streams.get_mut(&request_id).filter(|slot|slot.nonce==nonce).ok_or_else(ServiceError::cancelled)?;
                slot.response=Some(response);slot.reading=false;slot.bytes=next_size;slot.activity=Instant::now();guard.armed=false;
                Ok(StreamRead{done:false,chunk:Some(chunk.to_vec())})
            }
        }
    }
}
