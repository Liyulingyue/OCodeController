// IndexedDB：消息缓存（离线回显）+ 草稿
// 注意：按 sessionId 分记录存储，绝不走 legacy 的单 JSON blob 反模式。

import { openDB, type IDBPDatabase } from 'idb';
import type { OpenCodeMessage } from '../api/types';

interface OcodeDB extends IDBPDatabase {
  // 名称冲突规避：openDB 返回类型自带泛型，这里用运行时结构即可
}

interface MessageCacheRecord {
  sessionId: string;
  messages: OpenCodeMessage[];
  updatedAt: number;
}

interface DraftRecord {
  sessionId: string;
  text: string;
  updatedAt: number;
}

let dbPromise: Promise<OcodeDB> | null = null;

function getDb(): Promise<OcodeDB> {
  if (!dbPromise) {
    dbPromise = openDB('ocode-controller', 1, {
      upgrade(db) {
        if (!db.objectStoreNames.contains('messages')) {
          db.createObjectStore('messages', { keyPath: 'sessionId' });
        }
        if (!db.objectStoreNames.contains('drafts')) {
          db.createObjectStore('drafts', { keyPath: 'sessionId' });
        }
      },
    }) as Promise<OcodeDB>;
  }
  return dbPromise;
}

// ---- 消息缓存 ----

export async function saveMessages(sessionId: string, messages: OpenCodeMessage[]): Promise<void> {
  const db = await getDb();
  await db.put('messages', { sessionId, messages, updatedAt: Date.now() } satisfies MessageCacheRecord);
}

export async function appendMessages(sessionId: string, extra: OpenCodeMessage[]): Promise<void> {
  if (extra.length === 0) return;
  const existing = await loadMessages(sessionId);
  const seen = new Set(existing.map((m) => m.info.id));
  const merged = [...existing, ...extra.filter((m) => !seen.has(m.info.id))];
  await saveMessages(sessionId, merged);
}

export async function loadMessages(sessionId: string): Promise<OpenCodeMessage[]> {
  try {
    const db = await getDb();
    const rec = (await db.get('messages', sessionId)) as MessageCacheRecord | undefined;
    return rec?.messages ?? [];
  } catch (e) {
    console.warn('[db] 读取消息缓存失败:', e);
    return [];
  }
}

// ---- 草稿 ----

export async function saveDraft(sessionId: string, text: string): Promise<void> {
  const db = await getDb();
  if (text) {
    await db.put('drafts', { sessionId, text, updatedAt: Date.now() } satisfies DraftRecord);
  } else {
    await db.delete('drafts', sessionId);
  }
}

export async function loadDraft(sessionId: string): Promise<string> {
  try {
    const db = await getDb();
    const rec = (await db.get('drafts', sessionId)) as DraftRecord | undefined;
    return rec?.text ?? '';
  } catch {
    return '';
  }
}
