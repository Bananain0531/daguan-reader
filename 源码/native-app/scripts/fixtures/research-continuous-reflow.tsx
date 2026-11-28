import React,{useState} from 'react';
import {createRoot} from 'react-dom/client';
import ResearchReflow from '@/components/research-reflow';
import {retainResearchTextDocument} from '@/lib/research-import-recognition';
import {buildResearchReflow} from '@/lib/research-reflow';
import {defaultResearchReadingPreferences} from '@/lib/research-reading-preferences';
const lease=retainResearchTextDocument(await(await fetch('/__reflow.pdf')).blob()),{pdf}=await lease.doc.ready;
const source=[];for(let page=1;page<=pdf.numPages;page++)source.push(...await buildResearchReflow(pdf,page,[],[]));
const translations=source.map(block=>({...block,status:'complete',translation:'第 '+block.page+' 页的研究证据支持当前结论。结论的适用范围仍由原文限定。'}));
const state=window.__reflow={visible:[],anchors:[],original:[],focus:[],source};
function Fixture(){
 const [instance,setInstance]=useState(0);
 const [page,setPage]=useState(1),[navigation,setNavigation]=useState(undefined),[mode,setMode]=useState('reflow'),[hover,setHover]=useState(undefined);
 const [preferences,setPreferences]=useState({...defaultResearchReadingPreferences,autoTranslate:false,paragraphFocus:true});
 Object.assign(state,{setInstance,setPage,setNavigation,setMode,setPreferences});
 return <ResearchReflow key={instance} owner="isolated-test" paperId="continuous-fixture" pdf={pdf} page={page} mode={mode} translations={translations} ocr={[]} preferences={preferences} hovered={hover} onHover={setHover} navigation={navigation} onPage={p=>{throw new Error('observation used legacy navigation');}} onVisiblePage={(p,b)=>{state.visible.push([p,b?.id]);setPage(p);}} onVisibleAnchor={a=>state.anchors.push(a)} onOriginal={b=>state.original.push(b)} onFocusBlock={b=>state.focus.push(b)}/>;
}
createRoot(document.querySelector('#fixture')).render(<React.StrictMode><Fixture/></React.StrictMode>);

