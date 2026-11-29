'use client';
import {useSyncExternalStore} from 'react';
import {Pause,Play,Volume2} from 'lucide-react';
import {ReadingSettingChoice} from './reading-setting-choice';
import {getReadingAudio,READING_AUDIO_SCENES} from '@/lib/reading-audio';

export default function ReadingAudioSettings(){
  const audio=getReadingAudio();
  const state=useSyncExternalStore(audio.subscribe,audio.getSnapshot,audio.getServerSnapshot);
  const active=state.playing||state.starting;
  return <section className="reading-settings-group reading-audio" aria-labelledby="reading-audio-title">
    <div className="reading-audio-heading reading-setting-row"><h3 id="reading-audio-title">阅读环境音</h3><button type="button" className="reading-audio-toggle" aria-label={active?'暂停环境音':'播放环境音'} aria-pressed={active} onClick={()=>active?audio.pause():void audio.play()}>{active?<Pause size={16}/>:<Play size={16}/>}<span>{state.playing?'暂停':state.starting?'取消':'播放'}</span></button></div>
    <ReadingSettingChoice label="声音场景" ariaLabel="环境音场景" value={state.scene}
      onChange={scene=>audio.setScene(scene)} options={READING_AUDIO_SCENES}/>
    <label className="reading-setting-row range-row"><span className="reading-audio-volume"><span><Volume2 size={14} aria-hidden="true"/>音量</span><output>{state.volume}%</output></span><input aria-label="环境音音量" type="range" min="0" max="100" step="1" value={state.volume} onChange={event=>audio.setVolume(Number(event.target.value))}/></label>
    <span className="sr-only" role="status">{state.starting?'正在准备环境音':state.playing?'环境音正在播放':'环境音已暂停'}</span>
    {state.error&&<p className="reading-audio-error" role="alert">{state.error}</p>}
  </section>;
}
