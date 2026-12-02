// OpenCode 后端配置 store（persist）
import { create } from 'zustand';
import { persist } from 'zustand/middleware';

export interface Backend {
  id: string;
  url: string;
  username: string;
  authToken: string;
  notes: string;
  /** 别名（用户内唯一，字母/数字/-/_）：已登录并同步后可用 /oc/<alias> 访问 */
  alias?: string;
  /** 启用别名式访问（走 /oc/<alias>，凭据由服务端注入） */
  viaAlias?: boolean;
  /** 是否参与云同步（关掉则该后端只留在本机） */
  syncEnabled?: boolean;
  source?: 'container';
}

interface BackendsState {
  backends: Backend[];
  /** id 可选：传入时保留原 id（云同步拉取的后端需与云端一致，反代按 id 查表） */
  add: (b: Omit<Backend, 'id'> & { id?: string }) => Backend;
  update: (id: string, b: Omit<Backend, 'id'>) => void;
  remove: (id: string) => void;
  byId: (id: string) => Backend | undefined;
}

function newId(): string {
  return crypto.randomUUID();
}

export const useBackends = create<BackendsState>()(
  persist(
    (set, get) => ({
      backends: [],

      add: (b) => {
        // 同 URL 去重（保持 legacy 行为）
        const exists = get().backends.find((x) => x.url === b.url);
        if (exists) return exists;
        const backend: Backend = { ...b, id: b.id ?? newId() };
        set({ backends: [...get().backends, backend] });
        return backend;
      },

      update: (id, b) => {
        set({
          backends: get().backends.map((x) => (x.id === id ? { ...b, id } : x)),
        });
      },

      remove: (id) => {
        set({ backends: get().backends.filter((x) => x.id !== id) });
      },

      byId: (id) => get().backends.find((x) => x.id === id),
    }),
    { name: 'ocode-backends' },
  ),
);
