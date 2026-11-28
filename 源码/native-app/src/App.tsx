import {lazy,Suspense,useEffect,useRef,useState,useSyncExternalStore} from 'react';
import Reader from '@reader/components/reader';
import {readerName} from '@reader/lib/reader-brand';
import ChineseReader from '@reader/components/chinese-reader';
import ResearchReader from '@reader/components/research-reader';
import ReadingPreferencesProvider from '@reader/components/reading-preferences-provider';
import {MobileRecordNavigation, type MobileRecordListState} from '@reader/components/mobile-record-navigation';
import type {ReadingMode} from '@reader/components/reader-app-header';
import {getDiskLibraryState,subscribeDiskLibrary} from '@reader/lib/local-data/disk-library';
import {noteBackupChange} from '@reader/components/library-backup-status';
import {initializeLocalLibrary} from './native-folder';
import {NativeLibraryStep} from './native-onboarding';
import {ReaderUpdateControls} from './reader-update';
import {checkReaderUpdate, getUpdateAddress, normalizeUpdateAddress, openUpdateDownload} from './update-check';
import {setAvailableReaderUpdate} from '@reader/lib/reader-update-state';
import {locationSnapshot,navigate,useLocation} from './router';

const StarterLibraryGate = (import.meta.env.MODE === 'zhidu' || import.meta.env.MODE === 'zhidu-public') ? lazy(() => import('./starter-library-gate')) : null;

type RecordJourney = {
  origin: string;
  target: string;
  libraryId: string;
  list: MobileRecordListState;
};

export default function App() {
  const location = useLocation();
  const [path, search] = location.split('?', 2);
  const query = new URLSearchParams(search);
  const mode: ReadingMode = path === '/chinese' ? 'chinese' : path === '/research' ? 'research' : 'english';
  const previewingRecord = !!query.get(mode === 'research' ? 'paper' : 'book') && !!query.get('record');
  const library=useSyncExternalStore(subscribeDiskLibrary,getDiskLibraryState);
  const [initializing,setInitializing]=useState(true),[error,setError]=useState(''),[about,setAbout]=useState(false);
  const dialog=useRef<HTMLDialogElement>(null);
  const [recordJourney, setRecordJourney] = useState<RecordJourney | null>(null);
  const exitingRecord = useRef('');
  const currentJourney = recordJourney?.libraryId === library.id ? recordJourney : null;

  function openRecord(target: string, list: MobileRecordListState) {
    if (!library.id) return;
    exitingRecord.current = '';
    setRecordJourney({origin: locationSnapshot(), target, libraryId: library.id, list});
    navigate(target);
  }

  function exitRecord() {
    if (!library.id || locationSnapshot() !== location || exitingRecord.current === location) return;
    exitingRecord.current = location;
    if (currentJourney?.target === location) {
      window.history.back();
      return;
    }
    setRecordJourney({
      origin: path,
      target: location,
      libraryId: library.id,
      list: {page: 'records', mode, kind: '', color: '', limit: 40, scrollTop: 0},
    });
    navigate(path, true);
  }

  useEffect(() => {
    if (!previewingRecord) exitingRecord.current = '';
  }, [previewingRecord]);
  useEffect(()=>{
    let active=true;
    void initializeLocalLibrary().catch(failure=>{if(active)setError(failure instanceof Error?failure.message:'本机资料库无法打开。');}).finally(()=>{if(active)setInitializing(false);});
    return()=>{active=false;};
  },[]);
  useEffect(()=>{
    const settings=()=>setAbout(true);
    const track=(event:Event)=>{const change=(event as CustomEvent<{workspace:string;key:string}>).detail;if(change)noteBackupChange(change.workspace,change.key);};
    const openDownload=(event:Event)=>{
      const download=(event as CustomEvent<{download?:string}>).detail?.download;
      if(download){
        event.preventDefault();
        void openUpdateDownload(download).catch(()=>setAbout(true));
      }
    };
    window.addEventListener('transight:native-settings',settings);
    window.addEventListener('transight-local-data-changed',track);
    window.addEventListener('transight:open-update-download',openDownload);
    return()=>{
      window.removeEventListener('transight:native-settings',settings);
      window.removeEventListener('transight-local-data-changed',track);
      window.removeEventListener('transight:open-update-download',openDownload);
    };
  },[]);
  useEffect(()=>{
    let cancelled=false;
    const address=getUpdateAddress();
    if(!address)return;
    const timer=setTimeout(()=>{
      void (async()=>{
        try{
          const found=await checkReaderUpdate(normalizeUpdateAddress(address));
          if(!cancelled&&found)setAvailableReaderUpdate(found);
        }catch{}
      })();
    },1200);
    return()=>{cancelled=true;clearTimeout(timer);};
  },[]);
  useEffect(()=>{if(about)dialog.current?.showModal();else dialog.current?.close();},[about]);
  useEffect(()=>{if(!['/','/chinese','/research'].includes(path))navigate('/',true);},[path]);
  const connected=!!library.id&&(library.status==='ready'||library.status==='browser');
  const recordPreview = previewingRecord ? {onExit: exitRecord} : undefined;
  const readerKey = previewingRecord ? location : path;
  const reader = mode === 'chinese' ? <ChineseReader key={readerKey} recordPreview={recordPreview}/> :
    mode === 'research' ? <ResearchReader key={readerKey} recordPreview={recordPreview}/> :
    <Reader key={readerKey} recordPreview={recordPreview}/>;
  const returnList = !previewingRecord && currentJourney?.origin === location ? currentJourney.list : null;
  const readerHost = <div className="native-reader-host"><ReadingPreferencesProvider key={library.id}>
    <MobileRecordNavigation.Provider value={{openRecord, returnList, clearReturnList: () => setRecordJourney(null)}}>
      {reader}
    </MobileRecordNavigation.Provider>
  </ReadingPreferencesProvider></div>;
  const opening = <main className="native-onboarding"><p role="status">正在打开本机资料库…</p></main>;
  return <div className="native-shell">
    {initializing ? opening : connected ?
      StarterLibraryGate && library.status === 'ready' && library.id ?
        <Suspense fallback={opening}><StarterLibraryGate key={library.id} owner={library.id}>{readerHost}</StarterLibraryGate></Suspense> : readerHost
      :<NativeLibraryStep startupError={error} disconnected={library.status==='disconnected'} libraryName={library.name}/>}
    <dialog ref={dialog} className="native-modal" aria-labelledby="reader-about-title" onClose={()=>setAbout(false)}>
      <div className="native-modal-header"><h2 id="reader-about-title">关于{readerName}</h2><button className="native-icon-button" onClick={()=>setAbout(false)} aria-label="关闭">×</button></div>
      <div className="native-device-content">
        <p>书籍和阅读记录保存在本机。使用 AI 时，应用通过你配置的 API Key 直接连接 DeepSeek。</p>
        <ReaderUpdateControls/>
        <button className="native-text-button" onClick={()=>setAbout(false)}>返回阅读</button>
      </div>
    </dialog>
  </div>;
}
