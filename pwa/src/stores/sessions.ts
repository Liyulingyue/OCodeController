// 会话（本地项目）store（persist）
// 一个「会话」= 本地配置项，绑定某个后端 + 工作目录，首次发消息时惰性创建远程会话（remoteSessionId）。
import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { newId } from '../id';

export interface SessionMeta {
  id: string;
  title: string;
  backendId: string;
  directory: string;
  remoteSessionId?: string;
  preferredModel?: string;
  /** 创建时间（排序兜底：还没发过言的会话按它排，打开会话不会顶位） */
  createdAt?: number;
  /** 最近一次「打开」时间（仅作记录，不参与排序） */
  lastAccess: number;
  /** 最近一次「用户发言」时间 —— 列表排序键。
   *  用它而不是 lastAccess：agent 输出不该把会话顶到最前，只有你自己说话才算。 */
  lastUserMessageAt?: number;
  /** 置顶（列表顶部的固定区） */
  pinned?: boolean;
  /** 生成进行中（SSE session.status / 本地发送驱动）→ 蓝点 */
  isWorking: boolean;
  /** 未读数（离开会话期间收到回复）→ 红点 + 计数 */
  unreadCount: number;
  /** 最近一次失败的文案（后端配额/网络等）→ 列表里显性标记，发新消息后清除 */
  lastError?: string;
  hasDraft?: boolean;
}

interface SessionsState {
  sessions: SessionMeta[];
  /** 当前正在查看的会话 id（非持久化）：用于避免"正在看却加未读" */
  activeSessionId: string;
  add: (s: Omit<SessionMeta, 'id' | 'createdAt' | 'lastAccess' | 'isWorking' | 'unreadCount'>) => SessionMeta;
  update: (id: string, patch: Partial<SessionMeta>) => void;
  remove: (id: string) => void;
  byId: (id: string) => SessionMeta | undefined;
  touch: (id: string) => void;
  enter: (id: string) => void;       // 进入会话：清未读、置活跃
  setActive: (id: string) => void;   // 页面挂载
  clearActive: (id: string) => void; // 页面卸载（仅当仍是自己才清）
  setWorking: (id: string, working: boolean) => void;
  /** force=true：即使正看着这个会话也记未读（例如页面在后台） */
  addUnread: (id: string, force?: boolean) => void;
  clearUnread: (id: string) => void;
  /** 用户发言 → 更新排序键（列表按它排序） */
  markUserMessage: (id: string) => void;
  /** 置顶 / 取消置顶 */
  togglePin: (id: string) => void;
  /** 后端绑定变更时（如后端被删除）清理悬挂引用 */
  detachBackend: (backendId: string) => void;
}



/**
 * 列表排序键：
 *  1. 置顶优先
 *  2. 用户最后一次发言（lastUserMessageAt）—— agent 输出不顶位，只有你说话才算
 *  3. 兜底 lastAccess（还没发过言的会话）
 *  4. id 兜底，保证顺序稳定不抖
 */
function sortSessions(list: SessionMeta[]): SessionMeta[] {
  return [...list].sort((a, b) => {
    if (!!a.pinned !== !!b.pinned) return a.pinned ? -1 : 1;
    const at = a.lastUserMessageAt ?? a.createdAt ?? a.lastAccess;
    const bt = b.lastUserMessageAt ?? b.createdAt ?? b.lastAccess;
    if (bt !== at) return bt - at;
    return a.id.localeCompare(b.id);
  });
}

export const useSessions = create<SessionsState>()(
  persist(
    (set, get) => ({
      sessions: [],
      activeSessionId: '',

      add: (s) => {
        const session: SessionMeta = {
          ...s,
          id: newId(),
          createdAt: Date.now(),
          lastAccess: Date.now(),
          isWorking: false,
          unreadCount: 0,
        };
        set({ sessions: sortSessions([session, ...get().sessions]) });
        return session;
      },

      update: (id, patch) => {
        set({
          sessions: sortSessions(
            get().sessions.map((s) => (s.id === id ? { ...s, ...patch } : s)),
          ),
        });
      },

      remove: (id) => {
        set({ sessions: get().sessions.filter((s) => s.id !== id) });
      },

      byId: (id) => get().sessions.find((s) => s.id === id),

      touch: (id) => {
        get().update(id, { lastAccess: Date.now() });
      },

      enter: (id) => {
        const session = get().sessions.find((s) => s.id === id);
        if (!session) return;
        get().update(id, { lastAccess: Date.now(), unreadCount: 0 });
        set({ activeSessionId: id });
      },

      setActive: (id) => set({ activeSessionId: id }),

      clearActive: (id) => {
        // 仅当仍指向自己时才清（切页时新页面的 effect 可能已先设置）
        if (get().activeSessionId === id) set({ activeSessionId: '' });
      },

      setWorking: (id, working) => {
        const session = get().sessions.find((s) => s.id === id);
        if (session && session.isWorking !== working) {
          get().update(id, { isWorking: working });
        }
      },

      addUnread: (id, force = false) => {
        const state = get();
        // 用户正在看这个会话（且页面在前台）→ 不加未读
        if (!force && state.activeSessionId === id) return;
        const session = state.sessions.find((s) => s.id === id);
        if (session) state.update(id, { unreadCount: session.unreadCount + 1 });
      },

      clearUnread: (id) => {
        const session = get().sessions.find((s) => s.id === id);
        if (session && session.unreadCount !== 0) get().update(id, { unreadCount: 0 });
      },

      markUserMessage: (id) => {
        get().update(id, { lastUserMessageAt: Date.now() });
      },

      togglePin: (id) => {
        const session = get().sessions.find((s) => s.id === id);
        if (session) get().update(id, { pinned: !session.pinned });
      },

      detachBackend: (backendId) => {
        const affected = get().sessions.filter((s) => s.backendId === backendId);
        if (affected.length === 0) return;
        set({
          sessions: get().sessions.map((s) =>
            s.backendId === backendId ? { ...s, backendId: '' } : s,
          ),
        });
      },
    }),
    {
      name: 'ocode-sessions',
      // isWorking 是瞬态，刷新页面后不恢复（避免蓝点僵死）
      partialize: (state) => ({
        sessions: state.sessions.map(({ isWorking: _w, ...rest }) => ({ ...rest, isWorking: false })),
      }),
    },
  ),
);
