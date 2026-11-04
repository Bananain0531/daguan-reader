"use client";
import {useRef, useState, type FormEvent, type ReactNode} from 'react';
import {Bookmark, Eye, EyeOff, LoaderCircle} from 'lucide-react';
import {Button} from '@/components/ui/button';
import {Input} from '@/components/ui/input';
import {Checkbox} from '@/components/ui/checkbox';
import {Tabs, TabsList, TabsTrigger} from '@/components/ui/tabs';

type Mode = 'login' | 'register' | 'legacy' | 'reset';
class AccountRequestError extends Error {
  constructor(message: string, readonly code?: string) {super(message);}
}
const errors: Record<string, string> = {
  INVALID_EMAIL_OR_PASSWORD: '邮箱或密码不正确，请重新输入。',
  INVALID_USERNAME_OR_PASSWORD: '账号或密码不正确，请重新输入。',
  USERNAME_IS_ALREADY_TAKEN: '这个账号已被使用，请换一个账号。',
  USERNAME_TOO_SHORT: '账号至少需要 3 个字符。', USERNAME_TOO_LONG: '账号不能超过 30 个字符。',
  INVALID_USERNAME: '账号只能使用英文、数字和下划线。',
  USERNAME_IS_IMMUTABLE: '登录账号设置后不能更改。',
  PASSWORD_TOO_SHORT: '密码至少需要 10 个字符。', PASSWORD_TOO_LONG: '密码不能超过 128 个字符。',
  INVALID_EMAIL: '请输入原来注册时使用的邮箱。',
};
export async function accountRequest(path: string, data: object) {
  const response = await fetch('/api/auth/' + path, {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(data)});
  const result = await response.json().catch(() => ({})) as {code?: string; errorCode?: string; error?: string; user?: unknown; token?: string};
  if (!response.ok) throw new AccountRequestError(response.status === 429 ? '尝试次数较多，请稍等一分钟再试。' : errors[result.code ?? ''] || (typeof result.error === 'string' ? result.error : '操作未完成，请稍后重试。'), result.errorCode ?? result.code);
  return result;
}
export default function AccountScreen({onAuthenticated, allowRemember = true, localLibraryDescription, onBusyChange, disabled = false, guestAction, onAuthenticationStart, allowAdminReset = false}: {onAuthenticated?: () => void | Promise<void>; allowRemember?: boolean; localLibraryDescription?: string; onBusyChange?: (busy: boolean) => void; disabled?: boolean; guestAction?: ReactNode; onAuthenticationStart?: () => void; allowAdminReset?: boolean} = {}) {
  const [mode, setMode] = useState<Mode>('login');
  const [username, setUsername] = useState(''), [email, setEmail] = useState(''), [password, setPassword] = useState(''), [confirm, setConfirm] = useState('');
  const [show, setShow] = useState(false), [remember, setRemember] = useState(allowRemember), [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const submitting = useRef(false);
  const resetLogin = useRef<{username: string; temporaryPassword: string} | null>(null);
  const newPassword = mode === 'register' || mode === 'reset';
  function changeMode(next: Mode) {
    if (next !== 'reset') resetLogin.current = null;
    setMode(next); setError(''); setNotice(''); setPassword(''); setConfirm(''); setShow(false);
  }
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (submitting.current || disabled) return;
    setError(''); setNotice('');
    if (newPassword && password !== confirm) {setError('两次输入的密码不一致。'); return;}
    onAuthenticationStart?.(); submitting.current = true; setBusy(true); onBusyChange?.(true);
    try {
      if (mode === 'reset') {
        const login = resetLogin.current;
        if (!login) return;
        await accountRequest('complete-password-reset', {...login, newPassword: password});
        changeMode('login');
        setNotice('密码已更新，请用新密码登录。');
        return;
      }
      if (mode === 'register') await accountRequest('sign-up/username', {username: username.trim(), password});
      else if (mode === 'legacy') await accountRequest('sign-in/email', {email: email.trim(), password, rememberMe: allowRemember && remember});
      else await accountRequest('sign-in/username', {username: username.trim(), password, rememberMe: allowRemember && remember});
      if (onAuthenticated) await onAuthenticated(); else window.location.assign('/');
    } catch (e) {
      if (allowAdminReset && mode === 'login' && e instanceof AccountRequestError && e.code?.toLowerCase() === 'password_change_required') {
        resetLogin.current = {username: username.trim(), temporaryPassword: password};
        changeMode('reset');
      } else setError(e instanceof Error ? e.message : '连接失败，请稍后重试。');
    }
    finally {setPassword(''); setConfirm(''); setShow(false); submitting.current = false; setBusy(false); onBusyChange?.(false);}
  }
  return <main className="account-page">
    <header className="account-topbar"><a className="brand" href="/login"><span className="brand-icon"><img src="/transight-icon.svg" alt="" width={34} height={34}/></span><span className="brand-name">Transight</span></a><span>{allowAdminReset ? '阅读器' : '英语阅读器'}</span></header>
    <div className="account-layout">
      <section className="account-story" aria-label="阅读体验介绍">
        <p className="account-eyebrow">READ. UNDERSTAND. REMEMBER.</p>
        <h1>读懂文字，<br/>看见更远的世界。</h1>
        <p className="account-story-description">{localLibraryDescription || <>让每一次阅读，都留下收获。<br/>书架、收藏和阅读进度，随账号保存。</>}</p>
        <div className="account-sample">
          <div className="account-sample-heading"><span>THE LETTER</span><Bookmark size={16} aria-hidden="true"/></div>
          <p>She sat on the <mark>bank</mark> of the river,<br/>holding a letter she had never opened.</p>
          <div className="account-sample-definition"><strong>bank</strong><span>n.</span><span>（河或湖的）岸</span></div>
          <div className="account-sample-footer">在故事里理解，在收藏里记住。</div>
        </div>
        <span className="account-story-caption">属于你的书架，属于你的阅读节奏。</span>
      </section>
      <section className="account-form-panel" aria-labelledby="account-title">
        {mode === 'login' || mode === 'register' ? <Tabs value={mode} onValueChange={value => {if (!busy && !disabled) changeMode(value as Mode);}}><TabsList className="account-tabs"><TabsTrigger value="login" disabled={busy || disabled}>登录</TabsTrigger><TabsTrigger value="register" disabled={busy || disabled}>注册</TabsTrigger></TabsList></Tabs> : <Button variant="ghost" className="account-back" onClick={() => changeMode('login')} disabled={busy || disabled}>返回账号登录</Button>}
        <h2 id="account-title">{mode === 'reset' ? '设置新密码' : mode === 'register' ? '开启你的阅读旅程' : mode === 'legacy' ? '旧邮箱账号登录' : '欢迎回来'}</h2>
        <p className="account-form-description">{mode === 'reset' ? `为 ${resetLogin.current?.username ?? ''} 设置你自己的密码。` : mode === 'register' ? '自设账号和密码，建立你的专属书架。' : mode === 'legacy' ? '使用此前注册的邮箱。登录后可在账号菜单设置登录账号。' : '登录账号，继续上一次的阅读。'}</p>
        <form onSubmit={submit} aria-busy={busy}>
          {mode === 'reset' ? <input type="hidden" name="username" autoComplete="username" value={resetLogin.current?.username ?? ''}/> : mode === 'legacy' ? <label className="account-field" htmlFor="account-email">原注册邮箱<Input id="account-email" name="email" type="email" autoComplete="username" maxLength={254} required value={email} onChange={event => setEmail(event.target.value)} placeholder="原来注册时使用的邮箱" disabled={busy || disabled}/></label> : <label className="account-field" htmlFor="account-username">账号<Input id="account-username" name="username" autoComplete="username" autoCapitalize="none" spellCheck={false} minLength={3} maxLength={30} pattern="[a-zA-Z0-9_]+" required value={username} onChange={event => setUsername(event.target.value)} placeholder="例如 reader_2026" disabled={busy || disabled} aria-describedby="account-username-hint"/><span id="account-username-hint" className="account-input-hint">3–30 位英文、数字或下划线，不区分大小写。</span></label>}
          <div className="account-field"><label htmlFor="account-password">{mode === 'reset' ? '新密码' : '密码'}</label><div className="account-password"><Input id="account-password" name="password" type={show ? 'text' : 'password'} autoComplete={newPassword ? 'new-password' : 'current-password'} minLength={newPassword ? 10 : undefined} maxLength={128} required value={password} onChange={event => setPassword(event.target.value)} placeholder={newPassword ? '至少 10 个字符' : '输入你的密码'} disabled={busy || disabled}/><Button type="button" variant="ghost" size="icon" aria-label={show ? '隐藏密码' : '显示密码'} aria-pressed={show} onClick={() => setShow(value => !value)} disabled={busy || disabled}>{show ? <EyeOff/> : <Eye/>}</Button></div></div>
          {newPassword && <label className="account-field" htmlFor="account-confirm">确认密码<Input id="account-confirm" name="confirm-password" type={show ? 'text' : 'password'} autoComplete="new-password" minLength={10} maxLength={128} required value={confirm} onChange={event => setConfirm(event.target.value)} placeholder="再次输入密码" disabled={busy || disabled}/></label>}
          {allowRemember && !newPassword && <div className="account-form-options"><label htmlFor="account-remember"><Checkbox id="account-remember" checked={remember} onCheckedChange={value => setRemember(value === true)} disabled={busy || disabled}/>保持登录</label></div>}
          {error && <p className="account-error" role="alert">{error}</p>}
          {notice && <p className="account-form-note" role="status">{notice}</p>}
          <Button className="account-submit" type="submit" disabled={busy || disabled}>{busy ? <><LoaderCircle className="animate-spin"/>正在处理…</> : mode === 'reset' ? '保存新密码' : mode === 'register' ? '创建账号' : '登录并继续阅读'}</Button>
          {mode === 'register' && <p className="account-form-note">无需邮箱，注册后即可使用。账号设置后不可更改。</p>}
        </form>
        {guestAction && <div className="account-guest-action">{guestAction}</div>}
        <p className="account-bottom-note">把喜欢的词句，留在自己的书页里。</p>
      </section>
    </div>
    <footer className="account-footer">Transight · 每一页，都是新的视野</footer>
  </main>;
}
