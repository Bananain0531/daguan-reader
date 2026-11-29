'use client';
import {useEffect,useState} from 'react';
import Reader from './reader';
import ChineseReader from './chinese-reader';
import ResearchReader from './research-reader';
// This route is a public shell with no account or private SSR data. Its assets
// can be cached independently of authenticated HTML and API responses.
export default function LocalReaderShell(){const [mode,setMode]=useState('');useEffect(()=>{setMode(new URLSearchParams(location.search).get('mode')||(location.pathname==='/research'?'research':location.pathname==='/chinese'?'chinese':'english'));},[]);if(!mode)return <p role="status">正在打开本机资料…</p>;return mode==='chinese'?<ChineseReader account={null}/>:mode==='research'?<ResearchReader account={null}/>:<Reader account={null}/>;}
