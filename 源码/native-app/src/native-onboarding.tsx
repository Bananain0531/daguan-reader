import {useRef,useState} from 'react';
import {FolderOpen} from 'lucide-react';
import {fileSelectionCancelled} from '@reader/lib/portable-files';
import {readerName} from '@reader/lib/reader-brand';
import {isAndroidNative,selectNativeFolderLibrary} from './native-folder';
import './native-onboarding.css';

export function NativeLibraryStep({startupError,disconnected=false,libraryName}:{startupError:string;disconnected?:boolean;libraryName?:string}){
  const [busy,setBusy]=useState(false),[error,setError]=useState(startupError);
  const running=useRef(false),appPrivate=isAndroidNative();
  async function chooseFolder(){
    if(running.current)return;
    running.current=true;setBusy(true);setError('');
    try{await selectNativeFolderLibrary();}
    catch(failure){if(!fileSelectionCancelled(failure))setError(failure instanceof Error?failure.message:'未能打开资料文件夹，请重新选择。');}
    finally{running.current=false;setBusy(false);}
  }
  return <main className="native-onboarding"><section className="native-onboarding-card">
    <div className="native-onboarding-brand"><img src="/transight-icon.png" width={24} height={24} alt=""/>{readerName}</div>
    <h1>{disconnected?'重新连接资料库':appPrivate?'建立应用内资料库':'选择资料保存文件夹'}</h1>
    {appPrivate?<p>{disconnected?'应用内资料库暂时无法打开。重新连接会保留原有书籍、笔记和高亮。':'书籍、笔记和高亮保存在本应用的私有存储中，不需要授权访问整个手机。'}</p>:disconnected?<p>上次使用的{libraryName?`「${libraryName}」`:'资料库'}暂时无法打开。请检查磁盘是否已连接，或重新选择原资料库文件夹。</p>:<p>先选择你希望保存书籍和阅读记录的位置。选择已有资料库会直接打开；选择其他文件夹会在其中创建专用资料库。</p>}
    <div className="native-onboarding-actions">
      <button className="native-primary-button" disabled={busy} onClick={()=>void chooseFolder()}><FolderOpen size={20}/>{busy?(appPrivate?'正在打开资料库…':'正在打开文件夹…'):appPrivate?(disconnected?'重新打开应用内资料库':'使用应用内资料库'):disconnected?'重新选择资料库文件夹':'选择资料保存文件夹'}</button>
    </div>
    <p className="native-onboarding-note">{appPrivate?'创建后下次直接打开。可在“本机资料与备份”导出 ZIP 迁移到其他设备；卸载应用或清除应用数据前请先备份。':'选择成功后会记住位置，下次直接打开。之后可在“本机资料与备份”中切换资料库或导入资料包。'}</p>
    {error&&<p role="alert" className="native-onboarding-error">{error}</p>}
  </section></main>;
}