import {useState} from 'react';
import {BookOpen, BookText, FlaskConical} from 'lucide-react';
import {navigate} from '../router';
import '@reader/components/reading-mode-nav.css';
export default function ReadingModeNav({active, beforeNavigate}: {active: 'english' | 'chinese' | 'research'; beforeNavigate?: () => Promise<boolean>}) {
  const [busy, setBusy] = useState(false);
  const modes = [{key: 'english', href: '/', label: '英语阅读', Icon: BookOpen}, {key: 'chinese', href: '/chinese', label: '中文阅读', Icon: BookText}, {key: 'research', href: '/research', label: '科研阅读', Icon: FlaskConical}] as const;
  return <nav className="reading-mode-nav" aria-label="阅读模式">{modes.map(({key, href, label, Icon}) => key === active ? <span key={key} aria-current="page"><Icon size={15}/><span>{label}</span></span> : <a key={key} href={href} aria-disabled={busy} onClick={async event => {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    try {if (!beforeNavigate || await beforeNavigate()) {window.dispatchEvent(new CustomEvent('transight:before-mode-leave', {detail: {from: active, to: key}}));navigate(href);}} finally {setBusy(false);}
  }}><Icon size={15}/><span>{label}</span></a>)}</nav>;
}
