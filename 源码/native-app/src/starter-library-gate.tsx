import {useEffect,useState,type ReactNode} from 'react';
import {prepareStarterLibrary,starterLibraryHandled} from './starter-library';

export default function StarterLibraryGate({owner,children}: {owner: string; children: ReactNode}) {
  const [ready,setReady] = useState(() => starterLibraryHandled(owner));
  const [attempt,setAttempt] = useState(0);
  const [status,setStatus] = useState('正在打开资料包…');
  const [error,setError] = useState('');

  useEffect(() => {
    if (ready) return;
    let mounted = true;
    const task = prepareStarterLibrary(owner, setStatus);
    task.promise.then(() => {
      if (mounted) setReady(true);
    }, failure => {
      if (mounted) setError(failure instanceof Error ? failure.message : '资料库暂时无法写入。');
    });
    return () => { mounted = false; task.unsubscribe(); };
  }, [owner,attempt,ready]);

  if (ready) return children;
  return <main className="native-onboarding"><section className="native-onboarding-card">
    <div className="native-onboarding-brand"><img src="/transight-icon.png" width={24} height={24} alt=""/>大观智读</div>
    <h1>{error ? '内置书架暂未就绪' : '正在准备你的书架'}</h1>
    {error ? <>
      <p className="native-onboarding-error" role="alert">{error}</p>
      <div className="native-onboarding-actions">
        <button className="native-primary-button" onClick={() => {setError('');setAttempt(n => n + 1);}}>重新导入</button>
        <button onClick={() => setReady(true)}>先进入书架</button>
      </div>
    </> : <>
      <p>首次打开时，书籍、论文和阅读导读会一同保存到本机。</p>
      <p className="native-onboarding-note" role="status">{status}</p>
    </>}
  </section></main>;
}
