import React,{useState} from 'react';
import {createRoot} from 'react-dom/client';
import AIConnectionSettings from '@reader/components/ai-connection-settings';
import '@reader/app/globals.css';
import '../../src/native.css';
import '../../src/reader-skin.css';
import '../../src/mobile-layout.css';
import '../../src/mobile-skins.css';
import {installMobileLayout} from '../../src/mobile-layout';
import {applyReadingAppearance} from '@reader/lib/reading-appearance';
document.documentElement.classList.add('transight-native');
installMobileLayout();
applyReadingAppearance('light',false);
function Fixture(){
  const [open,setOpen]=useState(true);
  return <><button type="button" onClick={()=>setOpen(true)}>打开 AI 设置</button><AIConnectionSettings ownerId="synthetic-agent-ui" open={open} onOpenChange={setOpen}/></>;
}
createRoot(document.getElementById('root')!).render(<Fixture/>);
