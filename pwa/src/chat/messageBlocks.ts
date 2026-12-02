// 将 OpenCodeMessage 拆分为可渲染块：正文（markdown）/ 思考 / 执行过程（折叠）
// 对齐 legacy ChatViewModel.formatPartContent 的语义。
import type { OpenCodeMessage, OpenCodeMessagePart } from '../api/types';

export type RenderBlock =
  | { kind: 'text'; content: string }
  | { kind: 'thought'; content: string }
  | { kind: 'steps'; content: string };

function formatPart(part: OpenCodeMessagePart): string {
  switch (part.type) {
    case 'tool': {
      const state = part.state;
      if (state?.status === 'completed') {
        return `[工具: ${state.title || part.tool}]\n${state.output || ''}`;
      }
      if (state?.status === 'error') {
        return `[工具出错: ${state.error || '未知错误'}]`;
      }
      if (state?.status === 'running' || state?.status === 'pending') {
        return `[执行中: ${state.title || part.tool}…]`;
      }
      return `[工具: ${part.tool || 'unknown'}]`;
    }
    case 'file': {
      const filename = (part.metadata?.['filename'] as string) || 'unknown';
      return `[文件: ${filename}]`;
    }
    default:
      return '';
  }
}

export function buildBlocks(message: OpenCodeMessage): RenderBlock[] {
  const blocks: RenderBlock[] = [];
  let textBuf: string[] = [];
  let stepsBuf: string[] = [];
  let inSteps = false;

  const flushText = () => {
    const content = textBuf.join('\n\n').trim();
    if (content) blocks.push({ kind: 'text', content });
    textBuf = [];
  };
  const flushSteps = () => {
    const content = stepsBuf.join('\n\n').trim();
    if (content) blocks.push({ kind: 'steps', content });
    stepsBuf = [];
  };

  for (const part of message.parts) {
    switch (part.type) {
      case 'text':
        if (part.text) textBuf.push(part.text);
        break;
      case 'reasoning':
        flushText();
        flushSteps();
        // 空思考块不渲染（否则会出现一个没有内容的折叠条）
        if (part.text?.trim()) blocks.push({ kind: 'thought', content: part.text });
        break;
      case 'step-start':
        flushText();
        inSteps = true;
        break;
      case 'step-finish':
        if (inSteps) flushSteps();
        inSteps = false;
        break;
      case 'snapshot':
      case 'patch':
      case 'agent':
      case 'compaction':
      case 'subtask':
      case 'retry':
        break;
      default: {
        // tool / file 等都归入执行过程
        const line = formatPart(part);
        if (!line) break;
        if (inSteps) {
          stepsBuf.push(line);
        } else {
          flushText();
          stepsBuf.push(line);
          inSteps = true;
        }
        break;
      }
    }
  }
  flushText();
  flushSteps();

  if (message.info.error) {
    blocks.push({ kind: 'text', content: `[错误: ${message.info.error.name}]` });
  }
  return blocks;
}

export function plainText(message: OpenCodeMessage): string {
  return message.parts
    .filter((p) => p.type === 'text')
    .map((p) => p.text || '')
    .join('\n');
}

export function modelLabel(message: OpenCodeMessage): string | undefined {
  if (message.info.role === 'assistant' && message.info.providerID && message.info.modelID) {
    return `${message.info.providerID}/${message.info.modelID}`;
  }
  return undefined;
}
