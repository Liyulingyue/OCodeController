import { OpenCodeCore, OpenCodeMessage, SseEvent } from '../core/OpenCodeCore';
import { ChatViewModel, DisplayMessage } from '../viewmodel/ChatViewModel';
import { parseMessageSegments, MessageSegment, MessageSegmentType, parseMarkdown, MarkdownSegment, MarkdownType } from '../utils/MessageParser';
import { KeyboardAvoidMode } from '@kit.ArkUI';
import router from '@ohos.router';
import promptAction from '@ohos.promptAction';

interface MessagePart {
  type: string;
  text: string;
}

interface ModelRef {
  providerID: string;
  modelID: string;
}

interface MessageBody {
  parts: MessagePart[];
  model?: ModelRef;
  agent?: string;
}

interface ErrorDetail {
  message?: string;
}

interface ErrorResponse {
  error?: ErrorDetail;
  message?: string;
}

interface ErrorObject {
  code?: number;
  message?: string;
}

interface PendingPermission {
  requestID: string;
  permission: string;
  patterns: string[];
  metadata?: Record<string, Object>;
}

class DisplayMessageDataSource implements IDataSource {
  private listeners: DataChangeListener[] = [];
  private messages: DisplayMessage[] = [];

  public setMessages(messages: DisplayMessage[]): void {
    const previous = this.messages;
    this.messages = messages;
    if (previous.length === messages.length) {
      let canPatchRows = true;
      for (let index = 0; index < messages.length; index++) {
        if (previous[index].id !== messages[index].id) {
          canPatchRows = false;
          break;
        }
      }
      if (canPatchRows) {
        for (let index = 0; index < messages.length; index++) {
          const before = previous[index];
          const after = messages[index];
          if (before.content !== after.content || before.isLoading !== after.isLoading || before.model !== after.model) {
            this.listeners.forEach((listener: DataChangeListener) => {
              listener.onDataChange(index);
            });
          }
        }
        return;
      }
    }
    this.listeners.forEach((listener: DataChangeListener) => {
      listener.onDataReloaded();
    });
  }

  public totalCount(): number {
    return this.messages.length;
  }

  public getData(index: number): DisplayMessage {
    return this.messages[index];
  }

  public registerDataChangeListener(listener: DataChangeListener): void {
    if (this.listeners.indexOf(listener) === -1) {
      this.listeners.push(listener);
    }
  }

  public unregisterDataChangeListener(listener: DataChangeListener): void {
    const index = this.listeners.indexOf(listener);
    if (index >= 0) {
      this.listeners.splice(index, 1);
    }
  }
}

@Entry
@Component
struct ChatPage {
  @State sessionId: string = '';
  @State sessionName: string = '会话';
  @State backendUrl: string = '';
  @State username: string = '';
  @State authToken: string = '';
  @State directory: string = '/';
  @State messages: DisplayMessage[] = [];
  @State inputText: string = '';
  @State isLoading: boolean = false;
  @State collapsedIds: string[] = [];
  private scroller: Scroller = new Scroller();
  private messageDataSource: DisplayMessageDataSource = new DisplayMessageDataSource();
  private core: OpenCodeCore = OpenCodeCore.getInstance();
  private viewModel: ChatViewModel = new ChatViewModel();
  @State realSessionId: string = '';
  @State preferredModel: string = '';
  @State lastMsgCursor: string = '';
  @State lastCachedMsgTime: number = 0;
  @State historyCursor: string = '';
  @State isLoadingHistory: boolean = false;
  @State historyNotice: string = '';
  @State pendingPermission: PendingPermission | null = null;
  @State isImmersiveMode: boolean = true;
  @State displayUsername: string = 'User';
  @StorageLink('themeAccent') themeAccent: string = '#07C160';
  @StorageLink('themeBgPrimary') themeBgPrimary: string = '#F5F5F5';
  @StorageLink('themeBgSecondary') themeBgSecondary: string = '#EDEDED';
  @StorageLink('themeBgCard') themeBgCard: string = '#FFFFFF';
  @StorageLink('themeTextPrimary') themeTextPrimary: string = '#333333';
  @StorageLink('themeTextSecondary') themeTextSecondary: string = '#888888';
  @StorageLink('themeTextTertiary') themeTextTertiary: string = '#999999';
  @StorageLink('themeTextMuted') themeTextMuted: string = '#BBBBBB';
  @StorageLink('themeBorderPrimary') themeBorderPrimary: string = '#E0E0E0';
  @StorageLink('themeLink') themeLink: string = '#007DFF';
  @StorageLink('themeStatusWorking') themeStatusWorking: string = '#2196F3';
  @StorageLink('themeStatusUnread') themeStatusUnread: string = '#FF3B30';
  @StorageLink('themeChatUserBg') themeChatUserBg: string = '#95EC69';
  @StorageLink('themeBorderSecondary') themeBorderSecondary: string = '#F0F0F0';
  @StorageLink('themeConfig') themeConfig: string = '#1677FF';
  @StorageLink('enableMarkdownRender') enableMarkdownRender: boolean = true;

  aboutToAppear() {
    this.getUIContext().setKeyboardAvoidMode(KeyboardAvoidMode.RESIZE);

    const params = router.getParams() as Record<string, Object>;
    if (params) {
      this.sessionId = (params['sessionId'] as string) || '';
      this.sessionName = (params['sessionName'] as string) || '会话';
      this.backendUrl = (params['backendUrl'] as string) || '';
      this.username = (params['username'] as string) || '';
      this.authToken = (params['authToken'] as string) || '';
      this.directory = (params['directory'] as string) || '/';
      const project = this.core.getProjectById(this.sessionId);
      console.info('[ChatPage] project from core:', JSON.stringify({
        id: project?.id,
        name: project?.name,
        preferredModel: project?.preferredModel,
        remoteSessionId: project?.remoteSessionId
      }));
      if (project && project.remoteSessionId) {
        this.realSessionId = project.remoteSessionId;
        console.info('[ChatPage] Loaded existing remote session ID:', this.realSessionId);
      }
      this.preferredModel = project?.preferredModel || '';
      console.info('[ChatPage] preferredModel set to:', this.preferredModel);
    }
    this.lastMsgCursor = '';
    this.lastCachedMsgTime = 0;
    this.core.setCurrentProject(this.sessionId);
    this.core.clearLeftFlag();
    if (this.realSessionId) {
      this.core.setCurrentSession(this.realSessionId);
    }

    if (OpenCodeCore.SSE_ENABLED) {
      this.core.setSseEventCallback((event: SseEvent) => this.handleSseEvent(event));
      if (this.realSessionId) {
        this.core.startSse(this.sessionId);
      }
    }

    this.isImmersiveMode = this.core.getImmersiveMode();
    this.displayUsername = this.core.getDisplayUsername() || 'User';

    const draft = this.core.getDraft(this.sessionId);
    if (draft) {
      this.inputText = draft;
    }

    this.loadCachedMessages();
    this.loadHistory();
  }

  private async loadCachedMessages() {
    if (!this.realSessionId) return;
    try {
      const cached = await this.core.getCachedMessages(this.realSessionId);
      if (cached.length > 0) {
        this.setMessages(this.viewModel.toDisplayMessages(cached));
        const last = this.messages[this.messages.length - 1];
        if (last && last.msgId) {
          this.lastCachedMsgTime = last.timestamp;
          this.lastMsgCursor = this.viewModel.buildAfterCursor(last.msgId, last.timestamp);
        }
        console.info('[ChatPage] Loaded cached messages:', cached.length);
        this.scrollToBottom();
      }
    } catch (e) {
      console.error('[ChatPage] Failed to load cached messages:', e);
    }
  }

  private setMessages(messages: DisplayMessage[]): void {
    this.messages = messages;
    this.messageDataSource.setMessages(messages);
  }

  private findMessageIndex(messageID: string): number {
    return this.messages.findIndex((msg: DisplayMessage): boolean => msg.id === messageID);
  }

  private hasTurnSseAssistant(turnStartIndex: number, userMsgId: string = ''): boolean {
    let startIndex = turnStartIndex < 0 ? 0 : turnStartIndex;
    if (userMsgId.length > 0) {
      const userIndex = this.findMessageIndex(userMsgId);
      if (userIndex >= 0) {
        startIndex = userIndex + 1;
      }
    }
    for (let index = startIndex; index < this.messages.length; index++) {
      const msg = this.messages[index];
      if (msg.role === 'assistant' && !msg.id.startsWith('loading-') && msg.content.trim().length > 0) {
        return true;
      }
    }
    return false;
  }

  private removeTemporarySendPlaceholders(userMsgId: string, loadingId: string): void {
    const retainedUserMsgId = userMsgId;
    this.setMessages(this.messages.filter((msg: DisplayMessage): boolean =>
      msg.id === retainedUserMsgId || msg.id !== loadingId
    ));
  }

  private replaceTemporaryUserMessage(userMsgId: string, newMsgs: DisplayMessage[]): DisplayMessage[] {
    const userIndex = this.findMessageIndex(userMsgId);
    if (userIndex < 0) {
      return newMsgs;
    }

    const tempUser = this.messages[userIndex];
    const replacementIndex = newMsgs.findIndex((msg: DisplayMessage): boolean =>
      msg.role === 'user' && msg.content === tempUser.content
    );
    if (replacementIndex < 0) {
      return newMsgs;
    }

    const replacementId = newMsgs[replacementIndex].id;
    this.messages[userIndex] = newMsgs[replacementIndex];
    this.setMessages([...this.messages]);
    return newMsgs.filter((msg: DisplayMessage): boolean => msg.id !== replacementId);
  }

  private applyHistoryMessageUpdates(historyMessages: DisplayMessage[]): DisplayMessage[] {
    const newMessages: DisplayMessage[] = [];
    let changed = false;

    historyMessages.forEach((historyMsg: DisplayMessage) => {
      const existingIndex = this.findMessageIndex(historyMsg.id);
      if (existingIndex < 0) {
        newMessages.push(historyMsg);
        return;
      }

      const current = this.messages[existingIndex];
      const historyHasContent = historyMsg.content.trim().length > 0;
      const currentNeedsContent = current.isLoading === true ||
        current.content.trim().length === 0 ||
        current.content === '思考中...';
      if (current.role === historyMsg.role && historyHasContent && currentNeedsContent) {
        this.messages[existingIndex] = historyMsg;
        changed = true;
      }
    });

    if (changed) {
      this.setMessages([...this.messages]);
    }
    return newMessages;
  }

  private mergeHistoryMessages(historyMessages: DisplayMessage[]): DisplayMessage[] {
    const hasLocalMessages = this.messages.some((msg: DisplayMessage): boolean =>
      msg.id.startsWith('user-') || msg.id.startsWith('loading-') || msg.isLoading === true
    );
    if (!hasLocalMessages) {
      return historyMessages;
    }

    const merged: DisplayMessage[] = [...historyMessages];
    this.messages.forEach((msg: DisplayMessage) => {
      const exists = merged.findIndex((item: DisplayMessage): boolean => item.id === msg.id) >= 0;
      if (!exists) {
        merged.push(msg);
      }
    });
    return merged;
  }

  private findLatestLoadingPlaceholderIndex(): number {
    for (let index = this.messages.length - 1; index >= 0; index--) {
      const msg = this.messages[index];
      if (msg.role === 'assistant' && msg.id.startsWith('loading-')) {
        return index;
      }
    }
    return -1;
  }

  private upsertAssistantMessage(messageID: string, content: string, isLoading: boolean): void {
    const index = this.findMessageIndex(messageID);
    if (index >= 0) {
      const current = this.messages[index];
      const next: DisplayMessage = {
        id: current.id,
        role: 'assistant',
        content: content.length > 0 ? content : current.content,
        timestamp: current.timestamp,
        isLoading: isLoading,
      };
      if (current.model) {
        next.model = current.model;
      } else if (this.preferredModel) {
        next.model = this.preferredModel;
      }
      if (current.msgId) {
        next.msgId = current.msgId;
      }
      this.messages[index] = next;
    } else {
      const msg: DisplayMessage = {
        id: messageID,
        role: 'assistant',
        content: content,
        timestamp: Date.now(),
        isLoading: isLoading,
      };
      if (this.preferredModel) {
        msg.model = this.preferredModel;
      }
      msg.msgId = messageID;
      const loadingIndex = this.findLatestLoadingPlaceholderIndex();
      if (loadingIndex >= 0) {
        this.messages[loadingIndex] = msg;
      } else {
        this.messages.push(msg);
      }
    }
    this.setMessages([...this.messages]);
  }

  private appendDeltaToMessage(messageID: string, delta: string): void {
    if (!messageID || !delta) {
      return;
    }

    const index = this.findMessageIndex(messageID);
    const isNewMessage = index < 0;
    if (isNewMessage) {
      const msg: DisplayMessage = {
        id: messageID,
        role: 'assistant',
        content: delta,
        timestamp: Date.now(),
        isLoading: true,
        msgId: messageID,
      };
      if (this.preferredModel) {
        msg.model = this.preferredModel;
      }
      const loadingIndex = this.findLatestLoadingPlaceholderIndex();
      if (loadingIndex >= 0) {
        this.messages[loadingIndex] = msg;
        this.setMessages([...this.messages]);
      } else {
        this.setMessages([...this.messages, msg]);
      }
      this.scrollToBottom();
      console.info('[ChatPage] streaming message created from delta:', messageID);
      return;
    }

    const current = this.messages[index];
    const next: DisplayMessage = {
      id: current.id,
      role: 'assistant',
      content: current.content + delta,
      timestamp: current.timestamp,
      isLoading: true,
    };
    if (current.model) {
      next.model = current.model;
    }
    if (current.msgId) {
      next.msgId = current.msgId;
    }
    this.messages[index] = next;
    this.setMessages([...this.messages]);
  }

  private formatSseMessage(info: Record<string, Object>): string {
    const rawParts = info['parts'] as Object[] | undefined;
    if (!Array.isArray(rawParts)) {
      return '';
    }

    const parts: string[] = [];
    rawParts.forEach((item: Object) => {
      const part = item as Record<string, Object>;
      const type = part['type'] as string;
      const text = (part['text'] as string) || '';
      if (type === 'text' && text.length > 0) {
        parts.push(text);
      } else if (type === 'reasoning' && text.length > 0) {
        parts.push(`<思考>\n${text}\n</思考>`);
      } else if (type === 'tool') {
        const tool = (part['tool'] as string) || 'unknown';
        parts.push(`[Tool: ${tool}]`);
      }
    });
    return parts.join('\n\n');
  }

  aboutToDisappear() {
    this.getUIContext().setKeyboardAvoidMode(KeyboardAvoidMode.OFFSET);
    this.core.saveDraft(this.sessionId, this.inputText);
    this.core.markCurrentProjectLeft();
    if (OpenCodeCore.SSE_ENABLED) {
      this.core.stopSse();
    }
    const refreshAt = Date.now().toString();
    console.info('[ChatPage] aboutToDisappear request sessions refresh',
      'sessionId:', this.sessionId,
      'realSessionId:', this.realSessionId,
      'isWorking:', this.core.isProjectWorking(this.sessionId),
      'refreshAt:', refreshAt);
    AppStorage.setOrCreate<string>('needRefreshSessions', 'true');
    AppStorage.setOrCreate<string>('refreshSessionsNow', refreshAt);
  }

  private handleSseEvent(event: SseEvent): void {
    const props = event.properties as Record<string, Object>;
    const sessionID = props?.['sessionID'] as string | undefined;

    if (sessionID && sessionID !== this.realSessionId) {
      return;
    }

    switch (event.type) {
      case 'permission.updated':
        console.info('[ChatPage] permission.updated:', props?.['type']);
        this.pendingPermission = {
          requestID: (props?.['id'] as string) || '',
          permission: (props?.['type'] as string) || '',
          patterns: Array.isArray(props?.['pattern']) ? props?.['pattern'] as string[] : [],
          metadata: (props?.['metadata'] as Record<string, Object>) || {},
        };
        break;

      case 'session.status':
        const status = props?.['status'] as Record<string, Object>;
        const statusType = (status?.['type'] as string) || '';
        console.info('[ChatPage] session.status:', statusType);
        if (statusType === 'idle') {
          this.finalizeStreamingMessage();
        }
        break;

      case 'message.updated':
        const info = props?.['info'] as Record<string, Object>;
        if (!info) {
          break;
        }
        const msgId = (info['id'] as string) || '';
        const role = (info['role'] as string) || '';
        const finish = (info['finish'] as string) || '';
        if (!msgId) {
          break;
        }
        if (role === 'assistant') {
          const existed = this.findMessageIndex(msgId) >= 0;
          this.upsertAssistantMessage(msgId, this.formatSseMessage(info), finish.length === 0);
          if (!existed) {
            console.info('[ChatPage] message.updated created assistant:', msgId);
            this.scrollToBottom();
          }
          if (finish.length > 0) {
            console.info('[ChatPage] message.updated completed assistant:', msgId, 'finish:', finish);
          }
        } else if (role === 'user') {
          console.debug('[ChatPage] message.updated ignored user:', msgId);
        }
        break;

      case 'text.delta':
        console.debug('[ChatPage] text.delta length:', ((props?.['delta'] as string) || '').length);
        const delta = (props?.['delta'] as string) || '';
        if (delta) {
          this.appendDeltaToMessage((props?.['messageID'] as string) || '', delta);
        }
        break;

      case 'message.part.updated':
        const updatedPart = props?.['part'] as Record<string, Object>;
        const updatedPartType = (updatedPart?.['type'] as string) || '';
        const updatedPartText = (updatedPart?.['text'] as string) || '';
        const updatedMessageID = (props?.['messageID'] as string) || '';
        console.debug('[ChatPage] message.part.updated length:', updatedPartText.length);
        if (updatedMessageID && updatedPartType === 'text' && updatedPartText.length > 0) {
          const existed = this.findMessageIndex(updatedMessageID) >= 0;
          this.upsertAssistantMessage(updatedMessageID, updatedPartText, true);
          if (!existed) {
            console.info('[ChatPage] message.part.updated created assistant:', updatedMessageID);
            this.scrollToBottom();
          }
        }
        break;

      case 'message.part.delta':
        console.debug('[ChatPage] message.part.delta length:', (((props?.['part'] as Record<string, Object>)?.['text'] as string) || '').length);
        const part = props?.['part'] as Record<string, Object>;
        const partType = (part?.['type'] as string) || '';
        const partDelta = (part?.['text'] as string) || '';
        if (partType === 'text' && partDelta.length > 0) {
          this.appendDeltaToMessage((props?.['messageID'] as string) || '', partDelta);
        }
        break;

      case 'session.idle':
        console.info('[ChatPage] session.idle');
        this.finalizeStreamingMessage();
        break;

      default:
        console.debug('[ChatPage] unhandled SSE event:', event.type);
        break;
    }
  }

  private finalizeStreamingMessage(): void {
    const nextMessages: DisplayMessage[] = [];
    let changed = false;

    for (let index = 0; index < this.messages.length; index++) {
      const msg = this.messages[index];
      if (msg.role === 'assistant' && msg.isLoading === true) {
        if (msg.content.trim().length === 0 || msg.content === '思考中...') {
          changed = true;
          continue;
        }
        const finished: DisplayMessage = {
          id: msg.id,
          role: msg.role,
          content: msg.content,
          timestamp: msg.timestamp,
          isLoading: false,
        };
        if (msg.model) {
          finished.model = msg.model;
        }
        if (msg.msgId) {
          finished.msgId = msg.msgId;
        }
        nextMessages.push(finished);
        changed = true;
      } else {
        nextMessages.push(msg);
      }
    }

    if (changed) {
      this.setMessages(nextMessages);
      this.scrollToBottom();
    }
    this.isLoading = false;
    console.info('[ChatPage] session.idle finalized, messages:', this.messages.length);
  }

  private async replyPermission(response: 'once' | 'always' | 'reject'): Promise<void> {
    if (!this.pendingPermission || !this.realSessionId) return;
    const requestID = this.pendingPermission.requestID;
    this.pendingPermission = null;
    const success = await this.core.replyPermission(this.realSessionId, requestID, response);
    if (!success) {
      AlertDialog.show({ message: '审批回复失败' });
    }
  }

  private async loadHistory() {
    const pending = this.core.getPendingMessage();
    const hasPending = pending && pending.sessionId === this.realSessionId && pending.isLoading;
    if (hasPending) {
      console.info('[ChatPage] loadHistory: pending request detected, loadingId:', pending!.loadingId);
    }

    const loadMode = this.core.getMessageLoadMode();
    this.historyNotice = '';

    if (loadMode === 'latest') {
      this.isLoadingHistory = true;
      const page = await this.viewModel.loadHistoryPage(
        this.backendUrl,
        this.authToken,
        this.directory,
        this.realSessionId,
        undefined,
        20,
        'desc',
        this.username,
        5000
      );
      console.info('[ChatPage] loadHistory got', page.items.length, 'items (latest mode)');
      if (page.loadFailed === true) {
        this.historyCursor = '';
        this.historyNotice = page.items.length > 0 ? '无法连接,已显示本地缓存' : '暂无历史消息';
        promptAction.showToast({ message: this.historyNotice, duration: 2500 });
      } else {
        this.historyCursor = page.cursor.previous || '';
      }
      this.setMessages(this.mergeHistoryMessages(page.items));
      this.isLoadingHistory = false;
      if (page.items.length > 0) {
        this.lastCachedMsgTime = page.items[page.items.length - 1].timestamp;
        if (page.cursor.next) {
          this.lastMsgCursor = this.viewModel.invertCursorForAfter(page.cursor.next);
        } else {
          const last = page.items[page.items.length - 1];
          if (last && last.msgId) {
            this.lastMsgCursor = this.viewModel.buildAfterCursor(last.msgId, last.timestamp);
          }
        }
        if (page.rawMessages && page.rawMessages.length > 0) {
          this.core.cacheMessages(this.realSessionId, page.rawMessages);
        }
        this.scrollToBottom();
      }
      if (hasPending) {
        this.isLoading = true;
        this.setMessages([...this.messages, {
          id: pending!.loadingId,
          role: 'assistant',
          content: '思考中...',
          timestamp: Date.now(),
          isLoading: true
        }]);
        this.scrollToBottom();
      }
    } else {
      this.viewModel.loadHistory(
        this.backendUrl,
        this.authToken,
        this.directory,
        this.realSessionId,
        (msgs: DisplayMessage[]) => {
          if (msgs.length > 0) {
            if (this.messages.length === 0) {
              this.setMessages(msgs);
            } else {
              this.setMessages([...msgs, ...this.messages]);
            }
            const last = this.messages[this.messages.length - 1];
            if (last && last.msgId) {
              this.lastMsgCursor = this.viewModel.buildAfterCursor(last.msgId, last.timestamp);
            }
            this.scrollToBottom();
          }
          if (hasPending) {
            this.isLoading = true;
            this.setMessages([...this.messages, {
              id: pending!.loadingId,
              role: 'assistant',
              content: '思考中...',
              timestamp: Date.now(),
              isLoading: true
            }]);
            this.scrollToBottom();
          }
        },
        this.username
      );
      this.historyCursor = '';
    }
  }

  private async loadPreviousMessages(): Promise<void> {
    if (this.historyCursor.length === 0 || this.isLoadingHistory) {
      return;
    }

    this.isLoadingHistory = true;
    try {
      const page = await this.viewModel.loadHistoryPage(
        this.backendUrl,
        this.authToken,
        this.directory,
        this.realSessionId,
        this.historyCursor,
        20,
        'desc',
        this.username,
        5000
      );
      if (page.loadFailed === true) {
        this.historyNotice = '加载历史消息失败';
        promptAction.showToast({ message: this.historyNotice, duration: 2500 });
        return;
      }
      this.historyNotice = '';
      this.historyCursor = page.cursor.previous || '';
      const newItems = page.items.filter((msg: DisplayMessage): boolean =>
        this.messages.findIndex((existing: DisplayMessage): boolean => existing.id === msg.id) === -1
      );
      if (newItems.length > 0) {
        this.setMessages([...newItems, ...this.messages]);
      }
    } catch (e) {
      console.error('[ChatPage] Failed to load previous messages:', e);
    } finally {
      this.isLoadingHistory = false;
    }
  }

  private scrollToBottom(delay: number = 100) {
    setTimeout(() => {
      this.scroller.scrollEdge(Edge.Bottom);
    }, delay);
  }

  @Builder
  renderMarkdownText(content: string) {
    ForEach(parseMarkdown(content), (segment: MarkdownSegment, index: number) => {
      if (segment.type === MarkdownType.CODE_BLOCK) {
        Column() {
          Text(segment.content)
            .fontSize(12)
            .fontColor(this.themeTextPrimary)
            .width('100%')
        }
        .width('100%')
        .padding(10)
        .backgroundColor('#F0F0F0')
        .borderRadius(8)
        .margin({ top: 4, bottom: 4 })
      } else {
        Text() {
          if (segment.type === MarkdownType.BOLD) {
            Span(segment.content).fontWeight(FontWeight.Bold).fontSize(15)
          } else if (segment.type === MarkdownType.CODE) {
            Span(segment.content)
              .fontSize(13)
              .fontColor('#D63384')
              .backgroundColor('#F5F5F5')
              .borderRadius(4)
          } else {
            Span(segment.content).fontSize(15)
          }
        }
        .width('100%')
      }
    }, (segment: MarkdownSegment, index: number) => `${index}_${segment.type}_${segment.content.length}`)
  }

  @Builder
  buildMessageItem(msg: DisplayMessage) {
    Column() {
      if (!this.isImmersiveMode) {
        if (msg.role === 'user') {
          Row() {
            Blank()
            Text(this.formatTime(msg.timestamp))
              .fontSize(11)
              .fontColor(this.themeTextMuted)
            Text(this.displayUsername)
              .fontSize(11)
              .fontColor(this.themeTextSecondary)
              .margin({ left: 8 })
          }
          .width('100%')
          .padding({ left: 16, right: 16, top: 8, bottom: 2 })
        } else {
          Row() {
            if (msg.model) {
              Text(msg.model.split('/').pop() || msg.model)
                .fontSize(11)
                .fontColor(this.themeAccent)
              Text(this.formatTime(msg.timestamp))
                .fontSize(11)
                .fontColor(this.themeTextMuted)
                .margin({ left: 8 })
            } else {
              Text(this.formatTime(msg.timestamp))
                .fontSize(11)
                .fontColor(this.themeTextMuted)
            }
            Blank()
          }
          .width('100%')
          .padding({ left: 16, right: 16, top: 8, bottom: 2 })
        }
      }

      Row() {
        if (msg.role === 'user') {
          Blank()
          Text(msg.content)
            .copyOption(CopyOptions.LocalDevice)
            .padding(12)
            .backgroundColor(this.themeChatUserBg)
            .borderRadius({ topLeft: 8, topRight: 2, bottomLeft: 8, bottomRight: 8 })
            .constraintSize({ maxWidth: '75%' })
            .fontSize(15)
            .margin({ right: 12 })
        } else {
          Row() {
            Stack() {
              Rect().fill(this.themeAccent).width(36).height(36).borderRadius(4)
              Text('AI')
                .fontSize(12).fontColor('#FFFFFF').fontWeight(FontWeight.Bold)
            }
            .margin({ right: 8 })
            .alignContent(Alignment.Center)

            Column() {
              if (msg.isLoading && (msg.content.length === 0 || msg.content === '思考中...')) {
                Column() {
                  Row() {
                    LoadingProgress().width(16).height(16)
                    Text('思考中...')
                      .fontSize(13)
                      .fontColor(this.themeTextSecondary)
                      .margin({ left: 6 })
                  }
                  Text('如果长时间没有回复，请检查目标模型是否欠费或速率限制...')
                    .fontSize(10)
                    .fontColor(this.themeTextMuted)
                    .margin({ top: 6, left: 22 })
                }
                .padding(12)
                .backgroundColor(this.themeBgCard)
                .borderRadius({ topLeft: 2, topRight: 8, bottomLeft: 8, bottomRight: 8 })
                .alignItems(HorizontalAlign.Start)
              } else {
                Column() {
                  ForEach(parseMessageSegments(msg.content), (segment: MessageSegment, index: number) => {
                    if (segment.type === MessageSegmentType.TEXT) {
                      if (segment.content.trim().length > 0) {
                        if (this.enableMarkdownRender) {
                          Column() {
                            this.renderMarkdownText(segment.content)
                          }
                          .padding({ left: 12, right: 12, top: 10, bottom: 10 })
                        } else {
                          Text(segment.content)
                            .copyOption(CopyOptions.LocalDevice)
                            .fontSize(15)
                            .padding({ left: 12, right: 12, top: 10, bottom: 10 })
                        }
                      }
                    } else {
                      Column() {
                        Row() {
                          Text('执行过程' + (this.collapsedIds.indexOf(`${msg.id}_${index}`) === -1 ? ' (展开)' : ' (收起)'))
                            .fontSize(10)
                            .fontColor(this.themeTextTertiary)
                        }
                        .width('100%')
                        .justifyContent(FlexAlign.Center)
                        .padding({ top: 6, bottom: 6 })
                        .backgroundColor(this.themeBorderSecondary)
                        .borderRadius(4)
                        .onClick(() => {
                          const key = `${msg.id}_${index}`;
                          const idx = this.collapsedIds.indexOf(key);
                          if (idx === -1) {
                            this.collapsedIds.push(key);
                          } else {
                            this.collapsedIds.splice(idx, 1);
                          }
                        })

                        if (this.collapsedIds.indexOf(`${msg.id}_${index}`) !== -1) {
                          Text(segment.content)
                            .copyOption(CopyOptions.LocalDevice)
                            .fontSize(12)
                            .fontColor(this.themeTextSecondary)
                            .padding(10)
                            .width('100%')
                            .textAlign(TextAlign.Start)
                        }
                      }
                      .padding({ left: 10, right: 10, top: 4, bottom: 4 })
                    }
                  }, (segment: MessageSegment, index: number) => `${msg.id}_${index}`)
                }
                .backgroundColor(this.themeBgCard)
                .borderRadius({ topLeft: 2, topRight: 8, bottomLeft: 8, bottomRight: 8 })
                .alignItems(HorizontalAlign.Start)
              }
            }
            .layoutWeight(1)
            .constraintSize({ maxWidth: '80%' })
          }
          .width('100%')
          .padding({ left: 12, right: 12 })
          .alignItems(VerticalAlign.Top)

          Blank()
        }
      }
      .width('100%')
      .alignItems(VerticalAlign.Top)
    }
    .width('100%')
    .padding({ left: 8, right: 8 })
  }

  private formatTime(ts: number): string {
    const d = new Date(ts);
    const month = (d.getMonth() + 1).toString().padStart(2, '0');
    const day = d.getDate().toString().padStart(2, '0');
    const hour = d.getHours().toString().padStart(2, '0');
    const min = d.getMinutes().toString().padStart(2, '0');
    return `${month}-${day} ${hour}:${min}`;
  }

  build() {
    Column() {
      Row() {
        Text('<')
          .fontSize(22)
          .fontColor(this.themeAccent)
          .padding({ left: 16, right: 16, top: 12, bottom: 12 })
          .onClick(() => router.back())

        Column() {
          Text(this.sessionName)
            .fontSize(17)
            .fontWeight(FontWeight.Medium)
            .maxLines(1)
          Text(this.directory || '/')
            .fontSize(11)
            .fontColor(this.themeTextSecondary)
            .maxLines(1)
        }
        .alignItems(HorizontalAlign.Center)
        .layoutWeight(1)

        Blank()

        Text('···')
          .fontSize(22)
          .padding({ left: 16, right: 16, top: 12, bottom: 12 })
          .onClick(() => {
            const project = this.core.getProjectById(this.sessionId);
            router.pushUrl({
              url: 'pages/SessionDetail',
              params: {
                id: this.sessionId,
                title: this.sessionName,
                backendId: project?.backendId || '',
                backendUrl: this.backendUrl,
                username: this.username,
                authToken: this.authToken,
                directory: this.directory,
                isEditing: true
              }
            });
          })
      }
      .width('100%')
      .height(56)
      .padding({ left: 8, right: 8 })
      .backgroundColor(this.themeBgCard)
      .expandSafeArea([SafeAreaType.SYSTEM], [SafeAreaEdge.TOP])

      Divider().height(0.5).color(this.themeBorderPrimary)

      List({ scroller: this.scroller, space: 8 }) {
        if (this.isLoadingHistory) {
          ListItem() {
            Row() {
              LoadingProgress().width(14).height(14)
              Text('加载历史消息...')
                .fontSize(12)
                .fontColor(this.themeTextTertiary)
                .margin({ left: 6 })
            }
            .height(32)
            .width('100%')
            .justifyContent(FlexAlign.Center)
          }
        } else if (this.historyNotice.length > 0) {
          ListItem() {
            Text(this.historyNotice)
              .fontSize(12)
              .fontColor(this.themeTextMuted)
              .width('100%')
              .height(32)
              .textAlign(TextAlign.Center)
          }
        } else if (this.historyCursor.length === 0 && this.messages.length > 0) {
          ListItem() {
            Text('没有更多消息')
              .fontSize(12)
              .fontColor(this.themeTextMuted)
              .width('100%')
              .height(32)
              .textAlign(TextAlign.Center)
          }
        }

        LazyForEach(this.messageDataSource, (msg: DisplayMessage) => {
          ListItem() {
            this.buildMessageItem(msg)
          }
        }, (msg: DisplayMessage) => msg.id)
      }
      .padding({ top: 12, bottom: 12 })
      .layoutWeight(1)
      .backgroundColor(this.themeBgSecondary)
      .scrollBar(BarState.Off)
      .align(Alignment.Top)
      .maintainVisibleContentPosition(true)
      .onReachStart(() => this.loadPreviousMessages())

      Column() {
        Row() {
          TextInput({ placeholder: '发送指令...', text: this.inputText })
            .layoutWeight(1)
            .backgroundColor(this.themeBgCard)
            .borderRadius(20)
            .padding({ left: 16, right: 16 })
            .onChange(v => this.inputText = v)
            .onFocus(() => this.scrollToBottom(350))
            .onSubmit(() => this.sendMessage())

          Button(this.isLoading ? '停止' : '发送')
            .margin({ left: 8 })
            .backgroundColor(this.themeAccent)
            .borderRadius(20)
            .enabled(this.isLoading || this.inputText.length > 0)
            .onClick(() => {
              if (this.isLoading) {
                console.info('[ChatPage] Stop button clicked');
                this.core.cancelPendingRequest();
                this.isLoading = false;
                this.setMessages(this.messages.filter(m => !m.isLoading));
                return;
              }
              this.sendMessage();
            })
        }
        .width('100%')
        .padding({ left: 8, right: 8, top: 8, bottom: 8 })
        .backgroundColor(this.themeBgCard)
      }
    }
    .width('100%')
    .height('100%')
    .bindSheet(!!this.pendingPermission, this.buildPermissionSheet, {
      dragBar: true,
      showClose: false,
      preferType: SheetType.BOTTOM,
      maskColor: 'rgba(0,0,0,0.5)',
      onDisappear: () => {}
    })
  }

  @Builder
  buildPermissionSheet() {
    Column() {
      Row() {
        Text('权限请求')
          .fontSize(16)
          .fontWeight(FontWeight.Medium)
        Blank()
        Text('X')
          .fontSize(18)
          .fontColor(this.themeTextSecondary)
          .onClick(() => { this.pendingPermission = null; })
      }
      .padding({ top: 16, bottom: 12, left: 20, right: 20 })

      Divider().color(this.themeBorderPrimary)

      Column() {
        Text(`权限类型: ${this.pendingPermission?.permission || ''}`)
          .fontSize(14)
          .fontColor(this.themeTextPrimary)
          .width('100%')
        Text(`操作: ${this.pendingPermission?.patterns?.join(', ') || ''}`)
          .fontSize(13)
          .fontColor(this.themeTextSecondary)
          .margin({ top: 6 })
          .width('100%')
      }
      .padding(20)
      .alignItems(HorizontalAlign.Start)
      .width('100%')

      Divider().color(this.themeBorderPrimary)

      Row() {
        Button('仅本次')
          .layoutWeight(1)
          .height(44)
          .backgroundColor(this.themeBgPrimary)
          .fontColor(this.themeTextPrimary)
          .onClick(() => this.replyPermission('once'))
        Divider().width(0.5).color(this.themeBorderPrimary).height(44)
        Button('始终允许')
          .layoutWeight(1)
          .height(44)
          .backgroundColor(this.themeAccent)
          .fontColor('#FFFFFF')
          .onClick(() => this.replyPermission('always'))
        Divider().width(0.5).color(this.themeBorderPrimary).height(44)
        Button('拒绝')
          .layoutWeight(1)
          .height(44)
          .backgroundColor(this.themeStatusUnread)
          .fontColor('#FFFFFF')
          .onClick(() => this.replyPermission('reject'))
      }
    }
    .width('100%')
    .backgroundColor(this.themeBgCard)
  }

  private async sendMessage() {
    console.info('[ChatPage] sendMessage called, isLoading:', this.isLoading, 'backendUrl:', !!this.backendUrl);
    const text = this.inputText.trim();
    if (!text || !this.backendUrl || this.isLoading) return;

    if (!this.realSessionId) {
      this.isLoading = true;
      try {
        const resp = await this.core.createBackendSession(this.backendUrl, this.username, this.authToken, this.directory, this.sessionName);
        if (resp && resp.id) {
          this.realSessionId = resp.id;
          this.core.setCurrentSession(resp.id);
          await this.core.updateRemoteSessionId(this.sessionId, resp.id);
          console.info('[ChatPage] Backend session created and linked:', this.realSessionId);
          if (OpenCodeCore.SSE_ENABLED) {
            this.core.startSse(this.sessionId);
          }
          this.loadHistory();
        } else {
          throw new Error('Failed to create backend session');
        }
      } catch (e) {
        const err = e as Error;
        this.setMessages([...this.messages, {
          id: `err-${Date.now()}`,
          role: 'assistant',
          content: `创建后端会话失败: ${err.message || String(e)}`,
          timestamp: Date.now()
        }]);
        this.isLoading = false;
        return;
      }
    } else {
      if (OpenCodeCore.SSE_ENABLED) {
        this.core.startSse(this.sessionId);
      }
    }

    const turnStartIndex = this.messages.length;
    const userMsgId = `user-${Date.now()}`;
    this.setMessages([...this.messages, {
      id: userMsgId,
      role: 'user',
      content: text,
      timestamp: Date.now()
    }]);
    this.inputText = '';
    this.isLoading = true;
    this.scrollToBottom();

    const beforeCursor = this.lastMsgCursor;
    const loadingId = `loading-${Date.now()}`;
    this.setMessages([...this.messages, {
      id: loadingId,
      role: 'assistant',
      content: '思考中...',
      timestamp: Date.now(),
      isLoading: true
    }]);

    const currentPreferredModel = this.core.getProjectById(this.sessionId)?.preferredModel || '';
    const proj = this.core.getProjectById(this.sessionId);
    console.info('[ChatPage] calling sendMessagePersistent, sessionId:', this.sessionId, 'proj url:', proj?.url, 'username:', proj?.username);

    this.core.sendMessagePersistent(
      this.sessionId,
      this.realSessionId,
      loadingId,
      text,
      currentPreferredModel,
      async (result) => {
        const response = result.response;
        const error = result.error;
        const respLoadingId = result.loadingId;
        if (this.isLoading) {
          this.isLoading = false;
        }
        this.removeTemporarySendPlaceholders(userMsgId, respLoadingId);
        const turnHasSseAssistant = this.hasTurnSseAssistant(turnStartIndex, userMsgId);

        if (error) {
          console.info('[ChatPage] sendMessage error:', error);
          this.setMessages([...this.messages, {
            id: `error-${Date.now()}`,
            role: 'assistant',
            content: error,
            timestamp: Date.now()
          }]);
          this.scrollToBottom();
          return;
        }

        if (response) {
          let newMsgs: DisplayMessage[] = [];
          let newRawMsgs: OpenCodeMessage[] | undefined;
          const responseContent = this.viewModel.formatMessage(response);
          if (beforeCursor || responseContent.trim().length === 0) {
            const completionCursor = beforeCursor.length > 0 ? beforeCursor : undefined;
            const completionOrder = beforeCursor.length > 0 ? 'asc' : 'desc';
            const page = await this.viewModel.loadHistoryPage(
              this.backendUrl,
              this.authToken,
              this.directory,
              this.realSessionId,
              completionCursor,
              50,
              completionOrder,
              this.username
            );
            newMsgs = this.applyHistoryMessageUpdates(page.items);
            newRawMsgs = page.rawMessages?.filter((msg: OpenCodeMessage): boolean =>
              this.findMessageIndex(msg.info.id) === -1
            );
            if (page.cursor.next) {
              this.lastMsgCursor = this.viewModel.invertCursorForAfter(page.cursor.next);
            }
          }
          newMsgs = this.replaceTemporaryUserMessage(userMsgId, newMsgs);

          if (turnHasSseAssistant) {
            console.info('[ChatPage] SSE streaming active, skipping HTTP response message');
            if (newMsgs.length > 0) {
              this.setMessages([...this.messages, ...newMsgs]);
            }
          } else {
            if (response.info.id && responseContent.trim().length > 0) {
              this.upsertAssistantMessage(response.info.id, responseContent, false);
              newMsgs = newMsgs.filter((msg: DisplayMessage): boolean => msg.id !== response.info.id);
            }
            if (newMsgs.length > 0) {
              this.setMessages([...this.messages, ...newMsgs]);
            } else {
              if (!response.info.id && responseContent.trim().length > 0) {
                this.setMessages([...this.messages, {
                  id: `resp-${Date.now()}`,
                  role: 'assistant',
                  content: responseContent,
                  timestamp: Date.now(),
                  model: this.preferredModel
                }]);
              }
            }
          }
          if (newRawMsgs && newRawMsgs.length > 0) {
            this.viewModel.appendCachedMessages(this.realSessionId, newRawMsgs);
          }
          this.finalizeStreamingMessage();
          this.scrollToBottom();
          this.core.clearDraft(this.sessionId);
        }
      }
    );
  }
}
