export type ReadingAudioScene='rain'|'ocean'|'summer'|'fire'|'birds'|'stream'|'wind'|'dawn'|'tent'|'meadow';
export const READING_AUDIO_SCENES=[
  {value:'rain',label:'雨声'}, {value:'ocean',label:'海风与潮汐'},
  {value:'summer',label:'夏日虫鸣'}, {value:'fire',label:'夜晚篝火'},
  {value:'birds',label:'林间鸟鸣'}, {value:'stream',label:'山涧溪流'}, {value:'wind',label:'林间风声'},
  {value:'dawn',label:'乡野清晨'}, {value:'tent',label:'帐篷雨与轻雷'}, {value:'meadow',label:'花田风声'},
] as const;
export interface ReadingAudioSnapshot {playing:boolean;starting:boolean;scene:ReadingAudioScene;volume:number;error:string}
export interface ReadingAudioOptions {
  createContext?:()=>AudioContext;
  storage?:Pick<Storage,'getItem'|'setItem'>|null;
  loadBuffer?:(scene:ReadingAudioScene,context:AudioContext,signal:AbortSignal)=>Promise<AudioBuffer>;
  schedule?:(callback:()=>void,delayMs:number)=>unknown;
  cancel?:(handle:unknown)=>void;
}
interface Voice {scene:ReadingAudioScene;source:AudioBufferSourceNode;gain:GainNode;retiring:boolean;timer:unknown}
export const READING_AUDIO_STORAGE_KEY='transight-reading-audio:v2';
const LEGACY_STORAGE_KEY='transight-reading-audio:v1';
const FADE_SECONDS=.8;
const INITIAL:ReadingAudioSnapshot=Object.freeze({playing:false,starting:false,scene:'rain',volume:25,error:''});
function isScene(value:unknown):value is ReadingAudioScene{return READING_AUDIO_SCENES.some(scene=>scene.value===value);}
function validVolume(value:unknown,fallback=25){return typeof value==='number'&&Number.isFinite(value)?Math.round(Math.max(0,Math.min(100,value))):fallback;}
function browserStorage():ReadingAudioOptions['storage']{try{return typeof window==='undefined'?null:window.localStorage;}catch{return null;}}
function browserContext(){const host=globalThis as typeof globalThis&{webkitAudioContext?:typeof AudioContext};const Context=host.AudioContext??host.webkitAudioContext;if(!Context)throw Error('AudioContext unavailable');try{return new Context({sampleRate:32000});}catch{return new Context();}}

// Decode one long recording at a time; superseded requests skip the queue.
const ambientDecodeQueues=new WeakMap<AudioContext,Promise<void>>();
async function decodeAmbientRecording(context:AudioContext,encoded:ArrayBuffer,signal:AbortSignal){
  const previous=ambientDecodeQueues.get(context)??Promise.resolve();let release:()=>void=()=>{};
  const pending=new Promise<void>(resolve=>{release=resolve;});ambientDecodeQueues.set(context,pending);
  await previous;
  try{if(signal.aborted)throw new DOMException('Canceled','AbortError');return await context.decodeAudioData(encoded);}finally{release();if(ambientDecodeQueues.get(context)===pending)ambientDecodeQueues.delete(context);}
}

/** Assets are packaged with the application, never fetched from a third-party host. */
async function loadAmbientRecording(scene:ReadingAudioScene,context:AudioContext,signal:AbortSignal){
  const response=await fetch('/audio/reading/'+scene+'.ogg',{signal});
  if(!response.ok)throw Error('Ambient recording unavailable');
  const encoded=await response.arrayBuffer();
  if(signal.aborted)throw new DOMException('Canceled','AbortError');
  const buffer=await decodeAmbientRecording(context,encoded,signal);
  if(signal.aborted)throw new DOMException('Canceled','AbortError');
  if(!buffer.length||!Number.isFinite(buffer.duration)||buffer.duration<1)throw Error('Invalid ambient recording');
  return buffer;
}

export class ReadingAudioController {
  private snapshot:ReadingAudioSnapshot;
  private readonly listeners=new Set<()=>void>();
  private readonly storage:ReadingAudioOptions['storage'];
  private readonly createContext:()=>AudioContext;
  private readonly loadBuffer:NonNullable<ReadingAudioOptions['loadBuffer']>;
  private readonly schedule:NonNullable<ReadingAudioOptions['schedule']>;
  private readonly cancel:NonNullable<ReadingAudioOptions['cancel']>;
  private context:AudioContext|null=null;
  private master:GainNode|null=null;
  private contextListener:(()=>void)|null=null;
  private readonly buffers=new Map<ReadingAudioScene,AudioBuffer>();
  private readonly voices=new Set<Voice>();
  private readonly voiceChanges=new Set<()=>void>();
  private activeVoice:Voice|null=null;
  private operation=0;
  private pendingPlay:Promise<void>|null=null;
  private pendingLoad:AbortController|null=null;
  private disposed=false;
  private idleTimer:unknown=null;
  constructor(options:ReadingAudioOptions={}){
    this.storage=options.storage===undefined?browserStorage():options.storage;
    this.createContext=options.createContext??browserContext;this.loadBuffer=options.loadBuffer??loadAmbientRecording;
    this.schedule=options.schedule??((callback,delay)=>setTimeout(callback,delay));
    this.cancel=options.cancel??(handle=>clearTimeout(handle as ReturnType<typeof setTimeout>));
    let scene:ReadingAudioScene='rain',volume=25;
    try{const legacy=JSON.parse(this.storage?.getItem(LEGACY_STORAGE_KEY)??'null');volume=validVolume(legacy?.volume);}catch{}
    try{const saved=JSON.parse(this.storage?.getItem(READING_AUDIO_STORAGE_KEY)??'null');if(saved&&typeof saved==='object'){if(isScene(saved.scene))scene=saved.scene;volume=validVolume(saved.volume,volume);}}catch{/* Preferences must not prevent playback. */}
    this.snapshot=Object.freeze({...INITIAL,scene,volume});
    if(typeof window!=='undefined')window.addEventListener('pagehide',this.handlePageHide);
  }
  get isDisposed(){return this.disposed;}
  getSnapshot=()=>this.snapshot;
  getServerSnapshot=()=>INITIAL;
  subscribe=(listener:()=>void)=>{this.listeners.add(listener);return()=>{this.listeners.delete(listener);};};
  private update(patch:Partial<ReadingAudioSnapshot>){
    const next={...this.snapshot,...patch};
    if((Object.keys(next) as (keyof ReadingAudioSnapshot)[]).every(key=>next[key]===this.snapshot[key]))return;
    this.snapshot=Object.freeze(next);for(const listener of [...this.listeners])listener();
  }
  private persist(){try{this.storage?.setItem(READING_AUDIO_STORAGE_KEY,JSON.stringify({scene:this.snapshot.scene,volume:this.snapshot.volume}));}catch{/* Sound is usable even when storage is unavailable. */}}
  private ramp(param:AudioParam,target:number,seconds:number){
    const now=this.context?.currentTime??0;
    if(typeof param.cancelAndHoldAtTime==='function')param.cancelAndHoldAtTime(now);
    else{const current=param.value;param.cancelScheduledValues(now);param.setValueAtTime(current,now);}
    param.linearRampToValueAtTime(target,now+seconds);
  }
  private ensureContext(){
    if(this.context&&this.context.state!=='closed')return this.context;
    this.detachContext();const context=this.createContext();this.context=context;
    try{
      this.master=context.createGain();this.master.gain.value=this.snapshot.volume/100;this.master.connect(context.destination);
      this.contextListener=()=>{
        if(this.context!==context||context.state==='running')return;
        this.operation++;this.pendingLoad?.abort();this.pendingLoad=null;this.pendingPlay=null;this.activeVoice=null;
        for(const voice of [...this.voices])this.removeVoice(voice);
        this.update({playing:false,starting:false});
      };
      context.addEventListener('statechange',this.contextListener);return context;
    }catch(error){this.detachContext();if(context.state!=='closed')void context.close().catch(()=>{});throw error;}
  }
  private detachContext(){
    if(this.context&&this.contextListener)this.context.removeEventListener('statechange',this.contextListener);
    this.contextListener=null;try{this.master?.disconnect();}catch{}
    this.master=null;this.context=null;this.buffers.clear();
  }
  private removeVoice(voice:Voice){
    if(!this.voices.has(voice))return;this.voices.delete(voice);
    if(voice.timer!==null)this.cancel(voice.timer);voice.timer=null;voice.source.onended=null;
    if(this.activeVoice===voice)this.activeVoice=null;
    try{voice.source.stop();}catch{}try{voice.source.disconnect();}catch{}try{voice.gain.disconnect();}catch{}
    for(const listener of [...this.voiceChanges])listener();
  }
  private retireVoice(voice:Voice){
    if(!this.voices.has(voice)||voice.retiring)return;
    if(!this.context||this.context.state!=='running'){this.removeVoice(voice);return;}
    voice.retiring=true;this.ramp(voice.gain.gain,0,FADE_SECONDS);
    try{voice.source.stop(this.context.currentTime+FADE_SECONDS);}catch{this.removeVoice(voice);return;}
    // Wall time still releases nodes when system suspension stops audio time.
    voice.timer=this.schedule(()=>this.removeVoice(voice),FADE_SECONDS*1000+30);
  }
  private waitForFade(context:AudioContext,signal:AbortSignal):Promise<void>{
    if(this.voices.size<2||signal.aborted)return Promise.resolve();
    // Coalesce quick scene changes until the retiring sound has finished.
    // A long fade must never be cut short to make space for a third voice.
    return new Promise(resolve=>{
      const check=()=>{if(this.voices.size>=2&&!signal.aborted&&this.context===context)return;this.voiceChanges.delete(check);signal.removeEventListener('abort',check);resolve();};
      this.voiceChanges.add(check);signal.addEventListener('abort',check,{once:true});check();
    });
  }
  private startVoice(scene:ReadingAudioScene,context:AudioContext,buffer:AudioBuffer){
    if(!this.master)throw Error('Audio output unavailable');
    const previous=this.activeVoice;
    const fading=[...this.voices].filter(voice=>voice!==previous);
    for(const voice of fading.slice(0,previous?fading.length:Math.max(0,fading.length-1)))this.removeVoice(voice);
    const source=context.createBufferSource(),gain=context.createGain(),voice:Voice={scene,source,gain,retiring:false,timer:null};
    try{
      source.buffer=buffer;source.loop=true;gain.gain.value=0;source.connect(gain);gain.connect(this.master);this.voices.add(voice);
      source.onended=()=>{const wasActive=this.activeVoice===voice;this.removeVoice(voice);if(wasActive)this.update({playing:false,starting:false});};
      source.start();this.activeVoice=voice;this.ramp(gain.gain,1,FADE_SECONDS);if(previous)this.retireVoice(previous);
    }catch(error){if(!this.voices.has(voice))this.voices.add(voice);this.removeVoice(voice);throw error;}
  }
  private beginPlayback():Promise<void>{
    this.clearIdleTimer();this.pendingLoad?.abort();
    const operation=++this.operation,scene=this.snapshot.scene,request=new AbortController();
    this.pendingLoad=request;this.update({playing:!!this.activeVoice,starting:true,error:''});
    let context:AudioContext,resumed:Promise<void>;
    try{context=this.ensureContext();resumed=context.state==='running'?Promise.resolve():context.resume();}
    catch{this.pendingLoad=null;this.update({playing:false,starting:false,error:'暂时无法播放环境音，请重试。'});return Promise.resolve();}
    const timeout=this.schedule(()=>request.abort(),15000);
    const loaded=this.buffers.has(scene)?Promise.resolve(this.buffers.get(scene)!):Promise.resolve().then(()=>{if(request.signal.aborted)throw new DOMException('Canceled','AbortError');return this.loadBuffer(scene,context,request.signal);});
    let onAbort:()=>void=()=>{};
    const aborted=new Promise<never>((_,reject)=>{onAbort=()=>reject(new DOMException('Canceled','AbortError'));request.signal.addEventListener('abort',onAbort,{once:true});if(request.signal.aborted)onAbort();});
    const attempt=Promise.race([Promise.all([resumed,loaded]),aborted]).then(async([,buffer])=>{
      if(this.disposed||operation!==this.operation||request.signal.aborted)return;
      if(context!==this.context||context.state!=='running'){this.update({playing:false,starting:false});return;}
      await this.waitForFade(context,request.signal);
      if(this.disposed||operation!==this.operation||request.signal.aborted||context!==this.context||context.state!=='running')return;
      // Only the newest successful request may retain a decoded recording.
      this.startVoice(scene,context,buffer);this.buffers.clear();this.buffers.set(scene,buffer);
      this.update({playing:true,starting:false,error:''});
    }).catch(()=>{
      if(this.disposed||operation!==this.operation)return;
      const previous=this.activeVoice;
      if(previous&&context.state==='running'){
        this.update({scene:previous.scene,playing:true,starting:false,error:'未能切换环境音，请重试。'});this.persist();
      }else{
        this.handlePageHide();
        this.update({playing:false,starting:false,error:'环境音未能加载，请点击播放重试。'});
      }
    }).finally(()=>{
      this.cancel(timeout);request.signal.removeEventListener('abort',onAbort);
      if(operation===this.operation){this.pendingPlay=null;this.pendingLoad=null;}
    });
    this.pendingPlay=attempt;return attempt;
  }
  play=():Promise<void>=>{
    if(this.disposed)return Promise.resolve();
    if(this.snapshot.starting&&this.pendingPlay)return this.pendingPlay;
    if(this.snapshot.playing&&this.context?.state==='running')return Promise.resolve();
    return this.beginPlayback();
  };
  private stop(fade:boolean){
    this.operation++;this.pendingLoad?.abort();this.pendingLoad=null;this.pendingPlay=null;this.activeVoice=null;this.update({playing:false,starting:false,error:''});
    for(const voice of [...this.voices]){if(fade)this.retireVoice(voice);else this.removeVoice(voice);}
  }
  private clearIdleTimer(){if(this.idleTimer!==null)this.cancel(this.idleTimer);this.idleTimer=null;}
  pause=()=>{
    this.clearIdleTimer();this.stop(true);const operation=this.operation;
    // Close only the idle context after the fade. A newer click cancels this cleanup;
    // an already-closing context is detached before a replacement can be created.
    this.idleTimer=this.schedule(()=>{this.idleTimer=null;if(operation===this.operation&&!this.snapshot.playing&&!this.snapshot.starting)this.handlePageHide();},FADE_SECONDS*1000+50);
  };
  // Release the device on document exit, but retain preferences for a bfcache return.
  private handlePageHide=()=>{
    this.clearIdleTimer();this.stop(false);const context=this.context;this.detachContext();
    if(context&&context.state!=='closed')void context.close().catch(()=>{});
  };
  setScene=(scene:ReadingAudioScene)=>{
    if(this.disposed||!isScene(scene)||scene===this.snapshot.scene)return;
    const continuePlaying=this.snapshot.playing||this.snapshot.starting;
    this.update({scene,error:''});this.persist();
    if(continuePlaying)void this.beginPlayback();
  };
  setVolume=(volume:number)=>{
    if(this.disposed)return;const normalized=validVolume(volume,this.snapshot.volume);if(normalized===this.snapshot.volume)return;
    this.update({volume:normalized});this.persist();
    if(this.master&&this.context?.state==='running')this.ramp(this.master.gain,normalized/100,.04);
    else if(this.master)this.master.gain.value=normalized/100;
  };
  /** Panel unmounts only unsubscribe; dispose is for application teardown. */
  dispose=()=>{
    if(this.disposed)return;this.disposed=true;this.handlePageHide();
    if(typeof window!=='undefined')window.removeEventListener('pagehide',this.handlePageHide);
    this.listeners.clear();
  };
}
export function getReadingAudio(){
  const legacy=globalThis as typeof globalThis&{__transightReadingAudioV1__?:{dispose:()=>void}};
  legacy.__transightReadingAudioV1__?.dispose();
  const host=globalThis as typeof globalThis&{__transightReadingAudioV2__?:ReadingAudioController};
  if(host.__transightReadingAudioV2__&&!host.__transightReadingAudioV2__.isDisposed)return host.__transightReadingAudioV2__;
  return host.__transightReadingAudioV2__=new ReadingAudioController();
}
