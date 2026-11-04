import {useRef, useState, type FormEvent} from 'react';
import {Copy} from 'lucide-react';
import {Button} from '@reader/components/ui/button';
import {Input} from '@reader/components/ui/input';
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@reader/components/ui/dialog';

export type LifecycleAction = 'close' | 'reset-password';
export type AccountLifecycleTarget = {
  id: string;
  username: string | null;
  name: string;
  available: string;
  held: string | null;
};

export default function AdminAccountDialog({action, target, onChanged, onClose}: {
  action: LifecycleAction;
  target: AccountLifecycleTarget;
  onChanged: (message: string) => void;
  onClose: () => void;
}) {
  const closing = action === 'close';
  const label = closing ? '注销账号' : '重置密码';
  const identifier = target.username || target.id;
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState<{password?: string; expiry?: number} | null>(null);
  const [copyMessage, setCopyMessage] = useState('');
  const pending = useRef(false);
  const operation = useRef<string | null>(null);
  const passwordInput = useRef<HTMLInputElement>(null);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending.current || result || (closing && confirm !== identifier)) return;
    pending.current = true;
    setBusy(true);
    setError('');
    const idempotencyKey = operation.current ??= crypto.randomUUID();
    try {
      const response = await fetch('/api/admin/accounts/' + target.id + '/' + action, {
        method: 'POST',
        cache: 'no-store',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify(closing ? {idempotencyKey, confirmUsername: confirm} : {idempotencyKey}),
      });
      const body = await response.json().catch(() => null);
      if (!response.ok) {
        const message = typeof body?.error === 'string' && /[\u3400-\u9fff]/.test(body.error)
          ? body.error : '暂时无法完成此操作，请重试。';
        setError(message);
        return;
      }
      if (closing) {
        if (body?.status !== 'closed' && body?.status !== 'closing') throw new Error();
        onChanged(body.status === 'closing' ? '已停止账号服务，正在等待额度结算。' : '账号已注销。');
        onClose();
        return;
      }
      if (typeof body?.temporaryPassword === 'string' && body.temporaryPassword.length && Number.isFinite(body.expiresAt) && Math.abs(body.expiresAt) <= 8.64e15) {
        setResult({password: body.temporaryPassword, expiry: body.expiresAt});
      } else if (body?.replayed === true) {
        setResult({});
      } else {
        throw new Error();
      }
      onChanged('已重置密码，原登录会话已失效。');
    } catch {
      setError('未能确认操作结果。请重试以核对这次操作。');
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  async function copyPassword() {
    if (!result?.password) return;
    try {
      await navigator.clipboard.writeText(result.password);
      setCopyMessage('已复制。');
    } catch {
      passwordInput.current?.select();
      setCopyMessage('请复制已选中的临时密码。');
    }
  }

  return <Dialog open onOpenChange={open => {if (!open && !pending.current) onClose();}}>
    <DialogContent className="quota-dialog quota-lifecycle-dialog" onEscapeKeyDown={event => {if (pending.current) event.preventDefault();}}
      onPointerDownOutside={event => {if (pending.current || result) event.preventDefault();}}>
      <DialogHeader>
        <DialogTitle>{result ? '临时密码' : label}</DialogTitle>
        <DialogDescription>{target.name && target.name !== identifier ? target.name + ' · ' : ''}{identifier}</DialogDescription>
      </DialogHeader>
      {result ? <div className="quota-lifecycle-result">
        {result.password ? <>
          <p>请把临时密码交给用户。用户登录后需要设置新密码，关闭窗口后无法再次查看。</p>
          <div className="quota-secret-row">
            <Input ref={passwordInput} readOnly aria-label="临时密码" value={result.password} autoComplete="off" spellCheck={false}/>
            <Button type="button" variant="outline" onClick={() => void copyPassword()}><Copy size={15}/>复制</Button>
          </div>
          {result.expiry && <small>有效至 {new Intl.DateTimeFormat('zh-CN', {dateStyle: 'short', timeStyle: 'short'}).format(result.expiry)}</small>}
          {copyMessage && <span role="status">{copyMessage}</span>}
        </> : <p>上一次重置已生效。如果未收到临时密码，请关闭窗口后重新发起重置。</p>}
        <DialogFooter><Button type="button" onClick={onClose}>完成</Button></DialogFooter>
      </div> : <form onSubmit={submit} aria-busy={busy}>
        {closing ? <>
          <p>注销后，用户将无法登录或使用 AI。磁盘里的书籍和笔记仍可离线使用。</p>
          <dl className="quota-account-facts">
            <div><dt>可用额度</dt><dd>{target.available}</dd></div>
            {target.held && <div><dt>待结算额度</dt><dd>{target.held}</dd></div>}
          </dl>
          {target.held && <p>账号服务会立即停止，待当前任务结算后完成注销。</p>}
          <label>输入 {identifier} 确认注销
            <Input aria-label="确认账号" autoComplete="off" autoCapitalize="none" spellCheck={false} value={confirm}
              onChange={event => setConfirm(event.target.value)} disabled={busy} required/>
          </label>
        </> : <p>系统会生成临时密码，并让原密码和已登录的设备会话失效。</p>}
        {error && <p role="alert" className="quota-lifecycle-error">{error}</p>}
        <DialogFooter>
          <Button type="button" variant="outline" disabled={busy} onClick={onClose}>取消</Button>
          <Button type="submit" variant={closing ? 'destructive' : 'default'} disabled={busy || (closing && confirm !== identifier)}>
            {busy ? '正在处理…' : closing ? '确认注销' : '生成临时密码'}
          </Button>
        </DialogFooter>
      </form>}
    </DialogContent>
  </Dialog>;
}
