// 会话新建/编辑：后端选择、目录自动补全、远程会话绑定、模型选择
import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router';
import PageHeader from '../components/PageHeader';
import Sheet from '../components/Sheet';
import { opencodeApi } from '../api/opencodeClient';
import type { OpenCodeProviderModel, OpenCodeSession } from '../api/types';
import { useBackends } from '../stores/backends';
import { useSessions } from '../stores/sessions';
import { useSettings } from '../stores/settings';

function dirnameOf(path: string): string {
  const parts = path.replace(/[\\/]+$/, '').split(/[\\/]/);
  return parts[parts.length - 1] || path || '未命名会话';
}

// ---- 目录自动补全 ----

function PathAutocomplete(props: {
  backendUrl: string;
  username: string;
  authToken: string;
  value: string;
  onChange: (v: string) => void;
}) {
  const { backendUrl, username, authToken, value, onChange } = props;
  const recentPaths = useSettings((s) => s.recentPaths);
  const addRecentPath = useSettings((s) => s.addRecentPath);
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<string[]>([]);
  const [loading, setLoading] = useState(false);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const boxRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onClickOutside = (e: MouseEvent) => {
      if (boxRef.current && !boxRef.current.contains(e.target as Node)) setOpen(false);
    };
    window.addEventListener('mousedown', onClickOutside);
    return () => window.removeEventListener('mousedown', onClickOutside);
  }, [open]);

  useEffect(() => {
    if (!open || !backendUrl) return;
    clearTimeout(debounceRef.current);
    setLoading(true);
    debounceRef.current = setTimeout(async () => {
      const ref = { url: backendUrl, username, authToken };
      try {
        if (!value.trim()) {
          // 空输入：根目录列表 + 最近使用（listDir 已返回展示路径）
          const names = await opencodeApi.listDir(ref, '/', '/');
          setItems([...new Set([...recentPaths, ...names])].slice(0, 13));
        } else {
          const found = await opencodeApi.findDirectories(ref, '/', value.trim());
          setItems(found);
        }
      } catch {
        setItems([]);
      } finally {
        setLoading(false);
      }
    }, 400);
    return () => clearTimeout(debounceRef.current);
  }, [value, open, backendUrl, username, authToken, recentPaths]);

  function pick(path: string) {
    onChange(path);
    addRecentPath(path);
    setOpen(false);
  }

  return (
    <div ref={boxRef} className="relative">
      <input
        value={value}
        onChange={(e) => {
          onChange(e.target.value);
          setOpen(true);
        }}
        onFocus={() => setOpen(true)}
        placeholder="/ 或项目绝对路径"
        className="w-full rounded-lg border border-line bg-surface px-3 py-2.5 text-sm outline-none focus:border-accent"
        readOnly={false}
        inputMode="text"
        autoComplete="off"
      />
      {open && (items.length > 0 || loading) && (
        <div className="absolute z-30 mt-1 max-h-52 w-full overflow-y-auto rounded-lg border border-line bg-surface shadow-lg">
          {loading && <p className="px-3 py-2 text-xs text-muted">搜索中…</p>}
          {items.map((p) => {
            const isRecent = recentPaths.includes(p);
            return (
              <button
                key={p}
                type="button"
                className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm hover:bg-page"
                onClick={() => pick(p)}
              >
                <span aria-hidden>📁</span>
                <span className="truncate">{p}</span>
                {isRecent && <span className="ml-auto shrink-0 text-[10px] text-muted">最近</span>}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

// ---- 模型选择 ----

export function ModelPicker(props: {
  backendUrl: string;
  username: string;
  authToken: string;
  directory: string;
  open: boolean;
  onClose: () => void;
  value: string;
  onSelect: (model: string) => void;
}) {
  const { backendUrl, username, authToken, directory, open, onClose, value, onSelect } = props;
  const [models, setModels] = useState<OpenCodeProviderModel[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open || !backendUrl) return;
    setLoading(true);
    setError('');
    // 适配层已归一化为扁平模型列表（v1 按 connected 过滤；v2 来自 /api/model）
    opencodeApi
      .listModels({ url: backendUrl, username, authToken }, directory)
      .then(setModels)
      .catch((e) => setError(e instanceof Error ? e.message : String(e)))
      .finally(() => setLoading(false));
  }, [open, backendUrl, username, authToken, directory]);

  const grouped = useMemo(() => {
    const byProvider = new Map<string, OpenCodeProviderModel[]>();
    for (const m of models) {
      const key = m.providerName || m.providerID || '未知';
      const list = byProvider.get(key) ?? [];
      list.push(m);
      byProvider.set(key, list);
    }
    return byProvider;
  }, [models]);

  return (
    <Sheet open={open} title="选择模型" onClose={onClose}>
      <div className="max-h-[50dvh] overflow-y-auto px-4 pb-6">
        <button
          className="flex w-full items-center justify-between rounded-lg px-3 py-2.5 text-left text-sm hover:bg-page"
          onClick={() => {
            onSelect('');
            onClose();
          }}
        >
          <span>使用服务器默认模型</span>
          {value === '' && <span className="text-accent">✓</span>}
        </button>
        {loading && <p className="px-3 py-2 text-xs text-muted">加载模型列表…</p>}
        {error && <p className="px-3 py-2 text-xs text-unread">{error}</p>}
        {[...grouped.entries()].map(([provider, list]) => (
          <div key={provider}>
            <p className="px-3 pb-1 pt-3 text-[11px] font-medium text-muted">{provider}</p>
            {list.map((m) => {
              const key = `${m.providerID}/${m.modelID}`;
              return (
                <button
                  key={key}
                  className="flex w-full items-center justify-between rounded-lg px-3 py-2 text-left text-sm hover:bg-page"
                  onClick={() => {
                    onSelect(key);
                    onClose();
                  }}
                >
                  <span className="truncate">{m.name}</span>
                  {value === key && <span className="text-accent">✓</span>}
                </button>
              );
            })}
          </div>
        ))}
      </div>
    </Sheet>
  );
}

// ---- 主表单 ----

export default function SessionFormPage() {
  const { id } = useParams();
  const editing = Boolean(id);
  const navigate = useNavigate();
  const backends = useBackends((s) => s.backends);
  const { add, update, byId } = useSessions();
  const existing = byId(id ?? '');

  const [backendId, setBackendId] = useState(existing?.backendId ?? '');
  const [directory, setDirectory] = useState(existing?.directory ?? '');
  const [remoteSessionId, setRemoteSessionId] = useState(existing?.remoteSessionId ?? '');
  const [title, setTitle] = useState(existing?.title ?? '');
  const [preferredModel, setPreferredModel] = useState(existing?.preferredModel ?? '');

  const [backendSheet, setBackendSheet] = useState(false);
  const [remoteSheet, setRemoteSheet] = useState(false);
  const [modelSheet, setModelSheet] = useState(false);
  const [remoteList, setRemoteList] = useState<OpenCodeSession[]>([]);
  const [remoteLoading, setRemoteLoading] = useState(false);
  const [error, setError] = useState('');

  const backend = backends.find((b) => b.id === backendId);

  function openRemoteSheet() {
    if (!backend) return;
    setRemoteSheet(true);
    setRemoteLoading(true);
    opencodeApi
      .listSessions(backend)
      .then(setRemoteList)
      .catch(() => setRemoteList([]))
      .finally(() => setRemoteLoading(false));
  }

  function save() {
    if (!backendId) {
      setError('请选择后端');
      return;
    }
    if (!directory.trim()) {
      setError('请填写工作目录');
      return;
    }
    const finalTitle = title.trim() || dirnameOf(directory.trim());
    if (editing && id) {
      update(id, {
        title: finalTitle,
        backendId,
        directory: directory.trim(),
        remoteSessionId: remoteSessionId || undefined,
        preferredModel: preferredModel || undefined,
      });
      navigate(-1);
    } else {
      const created = add({
        title: finalTitle,
        backendId,
        directory: directory.trim(),
        remoteSessionId: remoteSessionId || undefined,
        preferredModel: preferredModel || undefined,
      });
      navigate(`/chat/${created.id}`);
    }
  }

  function removeSession() {
    if (!id) return;
    if (!window.confirm('确定删除此会话？仅删除本地配置，不删除远程会话数据。')) return;
    useSessions.getState().remove(id);
    navigate('/');
  }

  return (
    <div className="flex h-full flex-col bg-page">
      <PageHeader
        back
        title={editing ? '编辑会话' : '新建会话'}
        right={
          editing && (
            <button onClick={removeSession} className="text-xs text-unread">
              删除
            </button>
          )
        }
      />
      <div className="flex-1 space-y-4 overflow-y-auto p-4">
        {/* 后端 */}
        <div>
          <span className="mb-1 block text-xs text-secondary">后端{editing && '（不可修改）'}</span>
          <button
            disabled={editing}
            onClick={() => setBackendSheet(true)}
            className="flex w-full items-center justify-between rounded-lg border border-line bg-surface px-3 py-2.5 text-sm disabled:opacity-60"
          >
            <span className={backend ? '' : 'text-muted'}>
              {backend ? backend.notes || backend.url : '选择后端'}
            </span>
            <span className="text-muted">▾</span>
          </button>
        </div>

        {/* 目录 */}
        <div>
          <span className="mb-1 block text-xs text-secondary">工作目录</span>
          {editing ? (
            <p className="rounded-lg border border-line bg-surface px-3 py-2.5 text-sm text-secondary">
              {existing?.directory || '/'}
            </p>
          ) : (
            <PathAutocomplete
              backendUrl={backend?.url ?? ''}
              username={backend?.username ?? ''}
              authToken={backend?.authToken ?? ''}
              value={directory}
              onChange={setDirectory}
            />
          )}
        </div>

        {/* 远程会话绑定 */}
        <div>
          <span className="mb-1 block text-xs text-secondary">绑定远程会话</span>
          <button
            disabled={!backend || editing}
            onClick={openRemoteSheet}
            className="flex w-full items-center justify-between rounded-lg border border-line bg-surface px-3 py-2.5 text-sm disabled:opacity-60"
          >
            <span className={remoteSessionId ? '' : 'text-muted'}>
              {remoteSessionId
                ? remoteList.find((r) => r.id === remoteSessionId)?.title || remoteSessionId
                : '不绑定（首次发消息时自动创建）'}
            </span>
            <span className="text-muted">▾</span>
          </button>
        </div>

        {/* 标题 */}
        <label className="block">
          <span className="mb-1 block text-xs text-secondary">标题（可选，默认取目录名）</span>
          <input
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="如：修复登录 bug"
            className="w-full rounded-lg border border-line bg-surface px-3 py-2.5 text-sm outline-none focus:border-accent"
          />
        </label>

        {/* 模型 */}
        <div>
          <span className="mb-1 block text-xs text-secondary">模型</span>
          <button
            disabled={!backend}
            onClick={() => setModelSheet(true)}
            className="flex w-full items-center justify-between rounded-lg border border-line bg-surface px-3 py-2.5 text-sm disabled:opacity-60"
          >
            <span className={preferredModel ? '' : 'text-muted'}>
              {preferredModel || '使用服务器默认模型'}
            </span>
            <span className="text-muted">▾</span>
          </button>
        </div>

        {error && <p className="text-xs text-unread">{error}</p>}
      </div>

      <div className="pb-safe border-t border-line bg-surface p-4">
        <button onClick={save} className="w-full rounded-lg bg-accent py-2.5 text-sm font-medium text-white">
          {editing ? '保存' : '创建并进入'}
        </button>
      </div>

      {/* 后端选择弹层 */}
      <Sheet open={backendSheet} title="选择后端" onClose={() => setBackendSheet(false)}>
        <div className="max-h-[50dvh] overflow-y-auto px-4 pb-6">
          {backends.map((b) => (
            <button
              key={b.id}
              className="flex w-full items-center justify-between rounded-lg px-3 py-2.5 text-left text-sm hover:bg-page"
              onClick={() => {
                setBackendId(b.id);
                setRemoteSessionId('');
                setPreferredModel('');
                setBackendSheet(false);
              }}
            >
              <span className="truncate">{b.notes || b.url}</span>
              {backendId === b.id && <span className="text-accent">✓</span>}
            </button>
          ))}
        </div>
      </Sheet>

      {/* 远程会话绑定弹层 */}
      <Sheet open={remoteSheet} title="绑定远程会话" onClose={() => setRemoteSheet(false)}>
        <div className="max-h-[50dvh] overflow-y-auto px-4 pb-6">
          <button
            className="flex w-full items-center rounded-lg px-3 py-2.5 text-left text-sm text-accent hover:bg-page"
            onClick={() => {
              setRemoteSessionId('');
              setRemoteSheet(false);
            }}
          >
            不绑定（开启全新对话）
          </button>
          {remoteLoading && <p className="px-3 py-2 text-xs text-muted">加载远程会话…</p>}
          {remoteList.map((r) => (
            <button
              key={r.id}
              className="flex w-full items-center justify-between rounded-lg px-3 py-2.5 text-left text-sm hover:bg-page"
              onClick={() => {
                setRemoteSessionId(r.id);
                if (!directory) setDirectory(r.directory);
                setRemoteSheet(false);
              }}
            >
              <span className="min-w-0">
                <span className="block truncate">{r.title}</span>
                <span className="block truncate text-[11px] text-muted">{r.directory}</span>
              </span>
              {remoteSessionId === r.id && <span className="text-accent">✓</span>}
            </button>
          ))}
        </div>
      </Sheet>

      <ModelPicker
        backendUrl={backend?.url ?? ''}
        username={backend?.username ?? ''}
        authToken={backend?.authToken ?? ''}
        directory={directory || '/'}
        open={modelSheet}
        onClose={() => setModelSheet(false)}
        value={preferredModel}
        onSelect={setPreferredModel}
      />
    </div>
  );
}
