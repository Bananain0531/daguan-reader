import {useEffect, useRef, useState, type FormEvent} from 'react';
import {ChevronLeft, ChevronRight, Ellipsis, Search} from 'lucide-react';
import BillingReconciliation from '@reader/components/billing-reconciliation';
import {Button} from '@reader/components/ui/button';
import {Input} from '@reader/components/ui/input';
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@reader/components/ui/dialog';
import {DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger} from '@reader/components/ui/dropdown-menu';
import AdminAccountDialog, {type LifecycleAction} from './admin-account-dialog';
import '@reader/components/wallet-screen.css';
import './quota-screen.css';

type JsonObject = Record<string, unknown>;
type Quota = {balanceMicros: number; heldMicros: number; availableMicros: number};
type Wallet = Quota & {recentUsage: JsonObject[]; recentLedger: JsonObject[]; accountEvents: JsonObject[]};
const accountStatusLabels = {active: '正常', password_reset: '待修改密码', closing: '注销处理中', closed: '已注销'};
type AccountStatus = keyof typeof accountStatusLabels;
type Account = Quota & {id: string; username: string | null; name: string; status: AccountStatus; isAdmin: boolean; canResetPassword: boolean; lastLoginAt: number | null};
type AccountPage = {accounts: Account[]; page: number; pageSize: number; total: number; legacy: boolean; accountManagement: boolean};
type Action = 'credit' | 'revoke';
type Adjustment = {account: Account; action: Action; legacy: boolean};
type Operation = {idempotencyKey: string; amountMicros: number; reason: string};

const labels: Record<Action, string> = {credit: '发放额度', revoke: '收回额度'};
const reasons: Record<Action, string[]> = {
  credit: ['测试额度', '活动赠送', '人工发放'],
  revoke: ['发放修正', '测试结束', '人工收回'],
};
const amountFormat = new Intl.NumberFormat('zh-CN', {minimumFractionDigits: 2, maximumFractionDigits: 6});
const dateFormat = new Intl.DateTimeFormat('zh-CN', {dateStyle: 'short', timeStyle: 'short'});

function money(value: number) {
  return (value < 0 ? '−' : '') + '¥' + amountFormat.format(Math.abs(value) / 1_000_000);
}

function timestamp(value: unknown) {
  return typeof value === 'number' && Number.isFinite(value) && Math.abs(value) <= 8.64e15
    ? dateFormat.format(value)
    : '—';
}

function object(value: unknown): JsonObject {
  if (value && typeof value === 'object' && !Array.isArray(value)) return value as JsonObject;
  throw new Error('暂时无法读取额度信息，请重试。');
}

function count(value: unknown) {
  if (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0) return value;
  throw new Error('暂时无法读取额度信息，请重试。');
}

function quota(value: JsonObject): Quota {
  return {
    balanceMicros: count(value.balanceMicros),
    heldMicros: count(value.heldMicros),
    availableMicros: count(value.availableMicros),
  };
}

function records(value: unknown) {
  if (Array.isArray(value)) return value.map(object);
  throw new Error('暂时无法读取额度记录，请重试。');
}

function parseWallet(value: JsonObject): Wallet {
  return {...quota(value), recentUsage: records(value.recentUsage), recentLedger: records(value.recentLedger), accountEvents: value.accountEvents === undefined ? [] : records(value.accountEvents)};
}

function parseAccounts(value: JsonObject): AccountPage {
  const legacy = value.page === undefined && value.pageSize === undefined && value.total === undefined;
  const page = legacy ? 1 : count(value.page);
  const pageSize = legacy ? 25 : count(value.pageSize);
  if (!page || !pageSize) throw new Error('暂时无法读取账户列表，请重试。');
  const accounts = records(value.accounts).map((row): Account => {
    if (typeof row.id !== 'string' || !row.id) throw new Error('暂时无法读取账户列表，请重试。');
    const q = legacy
      ? quota({...row, availableMicros: count(row.balanceMicros) - count(row.heldMicros)})
      : quota(row);
    const status = row.status;
    if (value.accountManagement === true && status !== 'active' && status !== 'password_reset' && status !== 'closing' && status !== 'closed') {
      throw new Error('暂时无法读取账号状态，请重试。');
    }
    return {
      ...q,
      id: row.id,
      username: typeof row.username === 'string' && row.username ? row.username : null,
      name: typeof row.name === 'string' ? row.name : '',
      status: status === 'password_reset' || status === 'closing' || status === 'closed' ? status : 'active',
      isAdmin: row.isAdmin === true,
      canResetPassword: row.canResetPassword === true,
      lastLoginAt: typeof row.lastLoginAt === 'number' ? row.lastLoginAt : null,
    };
  });
  return {page, pageSize, total: legacy ? accounts.length : count(value.total), accounts, legacy, accountManagement: value.accountManagement === true};
}

function parseAmount(text: string) {
  const value = text.trim();
  if (!/^\d{1,7}(?:\.\d{1,6})?$/.test(value)) return null;
  const [whole, fraction = ''] = value.split('.');
  const micros = Number(whole) * 1_000_000 + Number(fraction.padEnd(6, '0'));
  return micros > 0 && micros <= 1_000_000_000_000 ? micros : null;
}

class QuotaError extends Error {
  constructor(message: string, readonly rejected: boolean, readonly conflict = false) {super(message);}
}

async function request(path: string, options?: RequestInit): Promise<JsonObject> {
  const response = await fetch(path, {cache: 'no-store', ...options});
  if (response.status === 401) throw new QuotaError('请先登录。', true);
  if (response.status === 403) throw new QuotaError('当前账号没有管理权限。', true);
  if (!response.ok) {
    const payload = await response.json().catch(() => null);
    const message = typeof payload?.error === 'string' && /[\u3400-\u9fff]/.test(payload.error)
      ? payload.error
      : '额度服务暂时无法处理请求，请重试。';
    throw new QuotaError(message, [400, 404, 409, 422].includes(response.status), response.status === 409);
  }
  return object(await response.json());
}

type Query<T> = {path: string | null; result: T | null; loading: boolean; error: string};

function useQuotaQuery<T>(path: string | null, parse: (value: JsonObject) => T, version: number) {
  const [state, setState] = useState<Query<T>>({path: null, result: null, loading: false, error: ''});
  useEffect(() => {
    if (!path) return;
    const controller = new AbortController();
    setState(old => ({path, result: old.path === path ? old.result : null, loading: true, error: ''}));
    void request(path, {signal: controller.signal}).then(parse).then(result => {
      if (!controller.signal.aborted) setState({path, result, loading: false, error: ''});
    }).catch(error => {
      if (!controller.signal.aborted) {
        const message = error instanceof QuotaError ? error.message : '暂时无法加载，请重试。';
        setState(old => ({path, result: old.path === path ? old.result : null, loading: false, error: message}));
      }
    });
    return () => controller.abort();
  }, [path, parse, version]);
  return state.path === path ? state : {path, result: null, loading: Boolean(path), error: ''};
}

function ledgerTitle(row: JsonObject) {
  if (row.kind === 'skin_purchase') return '皮肤购买';
  if (row.kind === 'credit') return '管理员发放';
  if (row.kind === 'revoke') return '管理员收回';
  if (row.kind === 'usage') return 'AI 使用扣费';
  if (row.kind === 'topup' || row.kind === 'approve') return '历史额度入账';
  return '额度变动';
}

function usageStatus(row: JsonObject) {
  if (row.status === 'settled') return '已结算';
  if (row.status === 'released') return '已释放';
  if (typeof row.reason === 'string' && row.reason.startsWith('usage_unknown:')) return '待核对';
  return '处理中';
}

function QuotaRecords({wallet, showReasons = false}: {wallet: Wallet; showReasons?: boolean}) {
  return <>
    <section aria-label="额度概览" className="quota-balances">
      <div>可用额度<strong>{money(wallet.availableMicros)}</strong></div>
      <div>总额度<strong>{money(wallet.balanceMicros)}</strong></div>
      {wallet.heldMicros > 0 && <div>使用中占用<strong>{money(wallet.heldMicros)}</strong></div>}
    </section>
    <section>
      <h2>额度变动</h2>
      {wallet.recentLedger.length ? <div className="quota-table-wrap"><table className="quota-table">
        <thead><tr><th scope="col">项目</th><th scope="col">金额</th><th scope="col">时间</th></tr></thead>
        <tbody>{wallet.recentLedger.map((row, i) => <tr key={String(row.id ?? i)}>
          <td><span>{ledgerTitle(row)}</span>{showReasons && (row.kind === 'credit' || row.kind === 'revoke') && typeof row.reason === 'string' && row.reason && <small>{row.reason}</small>}</td>
          <td className="quota-number">{typeof row.amount === 'number' ? (row.amount > 0 ? '+' : '') + money(row.amount) : '—'}</td>
          <td>{timestamp(row.created_at)}</td>
        </tr>)}</tbody>
      </table></div> : <p className="wallet-muted">暂无额度变动</p>}
    </section>
    <section>
      <h2>AI 使用记录</h2>
      {wallet.recentUsage.length ? <div className="quota-table-wrap"><table className="quota-table">
        <thead><tr><th scope="col">时间</th><th scope="col">状态</th><th scope="col">扣费</th></tr></thead>
        <tbody>{wallet.recentUsage.map((row, i) => <tr key={String(row.id ?? i)}>
          <td>{timestamp(row.created_at)}</td><td>{usageStatus(row)}</td>
          <td className="quota-number">{typeof row.charged_amount === 'number' ? money(row.charged_amount) : '—'}</td>
        </tr>)}</tbody>
      </table></div> : <p className="wallet-muted">暂无使用记录</p>}
    </section>
  </>;
}

function QuotaLoadStatus({loading, error, refresh}: {loading: boolean; error: string; refresh: () => void}) {
  if (error) return <div className="quota-load-status">
    <p role="alert" className="wallet-error">{error}</p>
    <Button type="button" variant="outline" size="sm" onClick={refresh}>重试</Button>
  </div>;
  return loading ? <p role="status" className="wallet-muted">正在加载…</p> : null;
}

function AdjustmentDialog({target, finish, close, refresh, suspend, visible}: {
  target: Adjustment;
  finish: (updated: Quota | null) => void;
  close: () => void;
  refresh: () => void;
  suspend: () => void;
  visible: boolean;
}) {
  const {account, action} = target;
  const [amount, setAmount] = useState('');
  const [reason, setReason] = useState(reasons[action][0]);
  const [note, setNote] = useState('');
  const [operation, setOperation] = useState<Operation | null>(null);
  const [busy, setBusy] = useState(false);
  const [unconfirmed, setUnconfirmed] = useState(false);
  const [conflict, setConflict] = useState(false);
  const [error, setError] = useState('');
  const submitting = useRef(false);
  const micros = parseAmount(amount);
  const exceedsAvailable = action === 'revoke' && micros !== null && micros > account.availableMicros;
  const accountName = account.username || account.id;
  const updated = operation === null ? null : account.availableMicros + (action === 'credit' ? operation.amountMicros : -operation.amountMicros);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting.current) return;
    if (!operation) {
      if (micros === null || exceedsAvailable) return;
      setError('');
      setOperation({
        amountMicros: micros,
        reason: note.trim() ? reason + '：' + note.trim() : reason,
        idempotencyKey: crypto.randomUUID(),
      });
      return;
    }
    submitting.current = true;
    setBusy(true);
    setError('');
    try {
      const data = await request('/api/admin/accounts/' + encodeURIComponent(account.id) + '/' + action, {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify(operation),
      });
      if (data.ok !== true) throw new Error('额度操作结果尚未确认。');
      finish(target.legacy && data.availableMicros === undefined ? null : quota(data));
    } catch (failure) {
      const rejected = failure instanceof QuotaError && failure.rejected;
      setUnconfirmed(!rejected);
      setConflict(rejected && failure.conflict);
      setError(rejected ? failure.message : '尚未收到确认。请点击「重试确认」查询同一次操作。');
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }

  const dismiss = () => {
    if (busy) return;
    if (unconfirmed) suspend();
    else close();
  };
  return <Dialog open={visible} onOpenChange={open => {if (!open) dismiss();}}>
    <DialogContent
      className="quota-dialog"
      showCloseButton={false}
      onEscapeKeyDown={event => {if (busy) event.preventDefault();}}
      onInteractOutside={event => {event.preventDefault();}}
    >
      <DialogHeader>
        <DialogTitle>{operation ? '确认' + labels[action] : labels[action]}</DialogTitle>
        <DialogDescription>用户 {accountName}{account.name && account.name !== accountName ? '（' + account.name + '）' : ''}</DialogDescription>
      </DialogHeader>
      <form onSubmit={submit} aria-busy={busy}>
        {operation ? <dl className="quota-review">
          <div><dt>{action === 'credit' ? '发放金额' : '收回金额'}</dt><dd>{money(operation.amountMicros)}</dd></div>
          <div><dt>预计可用额度</dt><dd>{updated === null ? '—' : money(updated)}</dd></div>
          <div><dt>原因</dt><dd>{operation.reason}</dd></div>
        </dl> : <>
          <p className="wallet-muted">{action === 'revoke' ? '最多可收回 ' : '当前可用额度 '}{money(account.availableMicros)}</p>
          <label>金额（元）<Input required inputMode="decimal" maxLength={14} autoComplete="off" value={amount} onChange={event => setAmount(event.target.value)}/></label>
          {amount.trim() && micros === null && <p className="wallet-error">请输入有效金额，最多六位小数。</p>}
          {exceedsAvailable && <p className="wallet-error">收回金额超过可用额度。</p>}
          <label>原因<select aria-label="原因" value={reason} onChange={event => setReason(event.target.value)}>
            {reasons[action].map(item => <option key={item}>{item}</option>)}
          </select></label>
          <label>备注（可选）<Input maxLength={200} value={note} onChange={event => setNote(event.target.value)}/></label>
        </>}
        {error && <p role="alert" className="wallet-error">{error}</p>}
        <DialogFooter>
          {!operation && <Button type="button" variant="outline" onClick={close}>取消</Button>}
          {operation && !unconfirmed && <Button type="button" variant="outline" disabled={busy} onClick={() => {
            if (conflict) {close();refresh();}
            else {setOperation(null);setError('');}
          }}>{conflict ? '刷新额度' : '返回修改'}</Button>}
          {unconfirmed && <Button type="button" variant="outline" disabled={busy} onClick={suspend}>暂时关闭</Button>}
          <Button
            type="submit"
            disabled={busy || (operation ? Boolean(error && !unconfirmed) : micros === null || exceedsAvailable)}
          >
            {busy ? '正在提交…' : unconfirmed ? '重试确认' : operation ? '确认' + labels[action] : '下一步'}
          </Button>
        </DialogFooter>
      </form>
    </DialogContent>
  </Dialog>;
}

function AdminQuota() {
  const [draft, setDraft] = useState('');
  const [search, setSearch] = useState({text: '', page: 1});
  const [legacy, setLegacy] = useState(false);
  const [version, setVersion] = useState(0);
  const [detail, setDetail] = useState<Account | null>(null);
  const [lifecycle, setLifecycle] = useState<{account: Account; action: LifecycleAction} | null>(null);
  const [adjustment, setAdjustment] = useState<Adjustment | null>(null);
  const [adjustmentVisible, setAdjustmentVisible] = useState(false);
  const [notice, setNotice] = useState('');
  const [exceptions, setExceptions] = useState(false);
  const basePath = '/api/admin/accounts';
  const pageQuery = legacy || (!search.text && search.page === 1)
    ? basePath
    : basePath + '?' + new URLSearchParams({q: search.text, page: String(search.page)});
  const list = useQuotaQuery(pageQuery, parseAccounts, version);
  const selected = useQuotaQuery(detail ? '/api/admin/accounts/' + encodeURIComponent(detail.id) + '/usage' : null, parseWallet, version);
  const refresh = () => setVersion(value => value + 1);
  useEffect(() => {
    if (list.result) setLegacy(list.result.legacy);
  }, [list.result]);
  let result = list.result;
  if (result?.legacy) {
    const text = search.text.toLocaleLowerCase();
    const matching = result.accounts.filter(account => [account.username, account.name]
      .some(value => value?.toLocaleLowerCase().includes(text)));
    const start = (search.page - 1) * result.pageSize;
    result = {...result, page: search.page, total: matching.length, accounts: matching.slice(start, start + result.pageSize)};
  }
  const maxPage = result ? Math.max(1, Math.ceil(result.total / result.pageSize)) : 1;

  function start(account: Account, action: Action) {
    setNotice('');
    setAdjustment({account, action, legacy: Boolean(result?.legacy)});
    setAdjustmentVisible(true);
  }

  function finish(updated: Quota | null) {
    if (!adjustment) return;
    const name = adjustment.account.username || adjustment.account.name || adjustment.account.id;
    const balance = updated ? '，可用额度 ' + money(updated.availableMicros) : '';
    setNotice(name + '已完成' + labels[adjustment.action] + balance + '。');
    setAdjustment(null);
    refresh();
  }

  return <>
    <header className="quota-admin-title"><h1>用户管理</h1><p>查看账号状态、额度和操作记录。</p></header>
    {notice && <p role="status" className="quota-admin-notice">{notice}</p>}
    {adjustment && !adjustmentVisible && <div className="quota-load-status">
      <p role="status">有一笔额度操作待确认。</p>
      <Button type="button" variant="outline" size="sm" onClick={() => setAdjustmentVisible(true)}>查看待确认操作</Button>
    </div>}
    <section>
      <form className="quota-search" role="search" onSubmit={event => {
        event.preventDefault();
        const text = draft.trim();
        if (search.text === text && search.page === 1) refresh();
        else setSearch({text, page: 1});
      }}>
        <Input type="search" maxLength={80} aria-label="搜索账号或昵称" placeholder="搜索账号或昵称" value={draft} onChange={event => setDraft(event.target.value)}/>
        <Button type="submit" variant="outline" disabled={!result && list.loading}><Search size={16}/>搜索</Button>
      </form>
      <QuotaLoadStatus loading={list.loading} error={list.error} refresh={refresh}/>
      {result && <>
        {result.legacy && <p className="wallet-muted">后台升级后可收回额度。</p>}
        {!result.accountManagement && <p className="wallet-muted">后台升级后可注销账号和重置密码。</p>}
        {result.accounts.length ? <div className="quota-table-wrap"><table className="quota-table">
          <thead><tr><th scope="col">账号</th>{result.accountManagement ? <th scope="col">状态</th> : <th scope="col">昵称</th>}<th scope="col">可用额度</th>{result.accountManagement && <th scope="col">最近登录</th>}<th scope="col">操作</th></tr></thead>
          <tbody>{result.accounts.map(account => <tr key={account.id}>
            <th scope="row">{account.username || (account.status === 'closed' ? '已注销账号' : '未设置账号')}{!account.username && <small>{account.id}</small>}{result.accountManagement && account.username && account.name !== account.username && <small>{account.name}</small>}</th>
            {result.accountManagement
              ? <td><span className="quota-account-status" data-status={account.status}>{accountStatusLabels[account.status]}</span>{account.isAdmin && <small>管理员</small>}</td>
              : <td>{account.name || '—'}</td>}
            <td className="quota-number">{money(account.availableMicros)}</td>
            {result.accountManagement && <td>{timestamp(account.lastLoginAt)}</td>}
            <td><div className="quota-row-actions">
              <Button size="sm" variant="outline" disabled={list.loading || Boolean(list.error) || Boolean(adjustment) || Boolean(lifecycle) || account.status === 'closing' || account.status === 'closed'} onClick={() => start(account, 'credit')}>{result.accountManagement ? '发放额度' : '发放'}</Button>
              {result.accountManagement ? <DropdownMenu>
                <DropdownMenuTrigger asChild><Button size="icon-sm" variant="ghost" aria-label={`${account.username || account.name || account.id} 的更多操作`}><Ellipsis size={17}/></Button></DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="quota-account-menu">
                  <DropdownMenuItem onSelect={() => setDetail(account)}>查看记录</DropdownMenuItem>
                  <DropdownMenuItem disabled={!account.availableMicros || list.loading || Boolean(list.error) || Boolean(adjustment) || Boolean(lifecycle) || account.status === 'closing' || account.status === 'closed'} onSelect={() => start(account, 'revoke')}>收回额度</DropdownMenuItem>
                  <DropdownMenuSeparator/>
                  <DropdownMenuItem disabled={!account.canResetPassword || account.isAdmin || list.loading || Boolean(list.error) || Boolean(adjustment) || Boolean(lifecycle)} onSelect={() => setLifecycle({account, action: 'reset-password'})}>重置密码</DropdownMenuItem>
                  <DropdownMenuItem variant="destructive" disabled={account.isAdmin || list.loading || Boolean(list.error) || Boolean(adjustment) || Boolean(lifecycle) || account.status === 'closing' || account.status === 'closed'} onSelect={() => setLifecycle({account, action: 'close'})}>注销账号</DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu> : <>
                <Button size="sm" variant="outline" disabled={list.loading || Boolean(list.error) || !account.availableMicros || result.legacy || Boolean(adjustment)} onClick={() => start(account, 'revoke')}>收回</Button>
                <Button size="sm" variant="ghost" onClick={() => setDetail(account)}>详情</Button>
              </>}
            </div></td>
          </tr>)}</tbody>
        </table></div> : <p className="wallet-muted">没有匹配的用户</p>}
        {maxPage > 1 && <nav aria-label="账户列表分页" className="quota-pagination">
          <Button type="button" variant="outline" size="icon-sm" aria-label="上一页" disabled={list.loading || search.page <= 1} onClick={() => setSearch({...search, page: search.page - 1})}><ChevronLeft size={16}/></Button>
          <span>{result.page} / {maxPage} 页 · {result.total} 位用户</span>
          <Button type="button" variant="outline" size="icon-sm" aria-label="下一页" disabled={list.loading || search.page >= maxPage} onClick={() => setSearch({...search, page: search.page + 1})}><ChevronRight size={16}/></Button>
        </nav>}
      </>}
    </section>
    <details className="quota-exceptions" onToggle={event => {if (event.currentTarget.open) setExceptions(true);}}>
      <summary>异常记录</summary>
      {exceptions && <BillingReconciliation compact refresh={async () => refresh()}/>}
    </details>
    {detail && <Dialog open onOpenChange={open => {if (!open) setDetail(null);}}>
      <DialogContent className="quota-dialog quota-detail">
        <DialogHeader><DialogTitle>账户详情</DialogTitle><DialogDescription>{detail.username || detail.name || detail.id}</DialogDescription></DialogHeader>
        <div className="wallet-page quota-page">
          <QuotaLoadStatus loading={selected.loading} error={selected.error} refresh={refresh}/>
          {selected.result && <QuotaRecords wallet={selected.result} showReasons/>}
          {selected.result && result?.accountManagement && <section>
            <h2>账号操作记录</h2>
            {selected.result.accountEvents.length ? <ul className="quota-account-events">
              {selected.result.accountEvents.map((event, index) => <li key={String(event.id ?? index)}>
                <span>{event.action === 'reset_password' ? '重置密码' : event.action === 'close' ? '注销账号' : '账号操作'}</span>
                {typeof event.actorName === 'string' && event.actorName && <small>{event.actorName}</small>}
                <time>{timestamp(event.createdAt)}</time>
              </li>)}
            </ul> : <p className="wallet-muted">暂无账号操作记录。</p>}
          </section>}
        </div>
      </DialogContent>
    </Dialog>}
    {adjustment && <AdjustmentDialog target={adjustment} finish={finish} close={() => setAdjustment(null)}
      refresh={refresh} suspend={() => setAdjustmentVisible(false)} visible={adjustmentVisible}/>}
    {lifecycle && <AdminAccountDialog action={lifecycle.action} target={{
      ...lifecycle.account,
      available: money(lifecycle.account.availableMicros),
      held: lifecycle.account.heldMicros ? money(lifecycle.account.heldMicros) : null,
    }} onChanged={message => {setNotice(message); refresh();}} onClose={() => setLifecycle(null)}/>}
  </>;
}

function MyQuota() {
  const [version, setVersion] = useState(0);
  const wallet = useQuotaQuery('/api/wallet', parseWallet, version);
  return <>
    <header className="quota-title">
      <h1>我的额度</h1>
      <Button variant="outline" size="sm" disabled={wallet.loading} onClick={() => setVersion(value => value + 1)}>刷新</Button>
    </header>
    <QuotaLoadStatus loading={wallet.loading} error={wallet.error} refresh={() => setVersion(value => value + 1)}/>
    {wallet.result && <QuotaRecords wallet={wallet.result}/>}
  </>;
}

export default function QuotaScreen({admin = false}: {admin?: boolean}) {
  return <main className="wallet-page quota-page">{admin ? <AdminQuota/> : <MyQuota/>}</main>;
}
