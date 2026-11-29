"use client";
import {BookOpen,BookText,FlaskConical} from 'lucide-react';
import {useRouter} from 'next/navigation';
import {useEffect} from 'react';
import './reading-mode-nav.css';
export default function ReadingModeNav({active,beforeNavigate}:{active:'english'|'chinese'|'research';beforeNavigate?:()=>Promise<boolean>}) {
  const router=useRouter();
  useEffect(()=>{if(navigator.onLine)for(const path of ['/','/chinese','/research'])router.prefetch(path);},[router]);
  function navigate(href:string,mode:string){if(!navigator.onLine)window.location.assign('/local?mode='+mode);else router.push(href);}
  return <nav className="reading-mode-nav" aria-label="阅读模式">{([
    {key:'english',href:'/',label:'英语阅读',Icon:BookOpen},
    {key:'chinese',href:'/chinese',label:'中文阅读',Icon:BookText},
    {key:'research',href:'/research',label:'科研阅读',Icon:FlaskConical},
  ] as const).map(({key,href,label,Icon})=>{const content=<><Icon size={15}/><span className="reading-mode-nav-label"><span>{label}</span>{key==='chinese'&&<small className="reading-mode-nav-status" aria-hidden="true">（开发测试版）</small>}</span></>;return key===active?<span key={key} aria-current="page">{content}</span>:<a key={key} href={href} aria-label={`切换到${label}`} onClick={async event=>{if(event.ctrlKey||event.metaKey||event.shiftKey||event.altKey)return;event.preventDefault();if(!beforeNavigate||await beforeNavigate()){window.dispatchEvent(new CustomEvent('transight:before-mode-leave',{detail:{from:active,to:key}}));navigate(href,key);}}}>{content}</a>;})}</nav>;
}
