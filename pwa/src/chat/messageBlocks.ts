// 将 OpenCodeMessage 拆分为可渲染块：正文（markdown）/ 思考 / 工具调用（结构化卡片）
// 工具不再拼成纯文本，而是保留 name/status/output/error/耗时，供卡片渲染。
import type { OpenCodeMessage, OpenCodeMessagePart } from '../api/types';

export type ToolStatus = 'pending' | 'running' | 'completed' | 'error';

/** 一个工具调用条目（卡片的一行） */
export interface ToolEntry {
  /** 稳定标识（callID 优先，用于分组与展开状态） */
  id: string;
  /** 工具名（read / bash / edit …） */
  name: string;
  /** 展示标题（工具自述优先） */
  title: string;
  status: ToolStatus;
  /** 输出内容 */
  output?: string;
  /** 错误信息 */
  error?: string;
  /** 耗时（ms），有起止时间才有 */
  duration?: number;
}

export type RenderBlock =
  | { kind: 'text'; content: string }
  | { kind: 'thought'; content: string }
  | { kind: 'tools'; items: ToolEntry[] };

/** 有些模型（或网关）把思考过程写进正文：<think>…</think> / <thinking>…</thinking> */
const THINK_RE = /<think(?:ing)?>([\s\S]*?)(?:<\/think(?:ing)?>|$)/gi;

export interface TextSegment {
  kind: 'text' | 'thought';
  content: string;
  /** 仅 thought 有意义：true = 已经见到 </think>（这一块说完了） */
  closed?: boolean;
}

/**
 * 把一段正文按 think 标签拆成「正文 / 思考」片段。
 * 流式过程中标签可能还没闭合 → 未闭合部分按思考处理，避免闪成正文。
 */
export function splitThink(text: string): TextSegment[] {
  if (!/<think/i.test(text)) {
    // 没有开启标签：清掉可能残留的 </think>，保持正文原样
    const stripped = text.replace(/<\/think(?:ing)?>/gi, '');
    return stripped.trim() ? [{ kind: 'text', content: stripped }] : [];
  }
  const out: TextSegment[] = [];
  let last = 0;
  THINK_RE.lastIndex = 0;
  for (let m = THINK_RE.exec(text); m; m = THINK_RE.exec(text)) {
    const before = text.slice(last, m.index);
    if (before.trim()) out.push({ kind: 'text', content: before });
    if (m[1].trim()) {
      out.push({
        kind: 'thought',
        content: m[1],
        closed: /<\/think(?:ing)?>$/i.test(m[0]),
      });
    }
    last = m.index + m[0].length;
  }
  const rest = text.slice(last);
  if (rest.trim()) out.push({ kind: 'text', content: rest });
  // 兜底：清掉孤立的闭合/开启标签
  return out
    .map((s) => ({ ...s, content: s.content.replace(/<\/?think(?:ing)?>/gi, '') }))
    .filter((s) => s.content.trim());
}

function partToTool(part: OpenCodeMessagePart): ToolEntry {
  const st = part.state;
  const isFile = part.type === 'file';
  const name = isFile ? 'file' : part.tool || part.type;
  const fileName = (part.metadata?.['filename'] as string) || '文件';
  const title = st?.title || (isFile ? fileName : name);
  const duration =
    part.time?.start && part.time?.end ? Math.max(0, part.time.end - part.time.start) : undefined;
  return {
    id: part.callID || part.id || `${name}:${title}`,
    name,
    title,
    status: st?.status ?? 'completed',
    output: st?.output,
    error: st?.error,
    duration,
  };
}

export function buildBlocks(message: OpenCodeMessage): RenderBlock[] {
  const blocks: RenderBlock[] = [];
  let textBuf: string[] = [];
  let toolBuf: ToolEntry[] = [];

  const flushText = () => {
    const content = textBuf.join('\n\n').trim();
    if (content) blocks.push({ kind: 'text', content });
    textBuf = [];
  };
  const flushTools = () => {
    if (toolBuf.length > 0) blocks.push({ kind: 'tools', items: toolBuf });
    toolBuf = [];
  };

  for (const part of message.parts) {
    switch (part.type) {
      case 'text':
        if (part.text) {
          // 正文里可能混着 <think>…</think>：拆成思考块 + 正文，别把标签漏给用户
          for (const seg of splitThink(part.text)) {
            if (seg.kind === 'thought') {
              flushText();
              flushTools();
              blocks.push({ kind: 'thought', content: seg.content });
            } else {
              textBuf.push(seg.content);
            }
          }
        }
        break;
      case 'reasoning':
        flushText();
        flushTools();
        // 空思考块不渲染（否则会出现一个没有内容的折叠条）
        if (part.text?.trim()) blocks.push({ kind: 'thought', content: part.text });
        break;
      case 'tool':
      case 'file':
        flushText();
        toolBuf.push(partToTool(part));
        break;
      case 'step-start':
      case 'step-finish':
      case 'snapshot':
      case 'patch':
      case 'agent':
      case 'compaction':
      case 'subtask':
      case 'retry':
        break;
      default: {
        // 未知类型：保留为一条工具条目，不丢内容
        flushText();
        toolBuf.push({
          id: part.id || `${part.type}-${toolBuf.length}`,
          name: part.type,
          title: part.type,
          status: 'completed',
        });
        break;
      }
    }
  }
  flushText();
  flushTools();

  if (message.info.error) {
    const data = message.info.error.data as { message?: string } | undefined;
    blocks.push({
      kind: 'text',
      content: `[错误] ${data?.message || message.info.error.name || '未知错误'}`,
    });
  }
  return blocks;
}

export function plainText(message: OpenCodeMessage): string {
  return message.parts
    .filter((p) => p.type === 'text')
    // 复制/「再问」时不要把思考标签带进去
    .map((p) => (p.text || '').replace(THINK_RE, ''))
    .join('\n')
    .trim();
}

export function modelLabel(message: OpenCodeMessage): string | undefined {
  if (message.info.role === 'assistant' && message.info.providerID && message.info.modelID) {
    return `${message.info.providerID}/${message.info.modelID}`;
  }
  return undefined;
}

/** 工具分组摘要：按工具名归并 → "bash ×2 · read ×1" */
export function summarizeTools(items: ToolEntry[]): string {
  const counts = new Map<string, number>();
  for (const it of items) counts.set(it.name, (counts.get(it.name) || 0) + 1);
  return [...counts.entries()].map(([name, n]) => (n > 1 ? `${name} ×${n}` : name)).join(' · ');
}
