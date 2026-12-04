import { assemble, compactHistory, getChatBudget, usedTokens } from '../context/chat.js';
import type { ChatContext, ChatLimits, ChatUsage, SummaryStore, UsageBaseline } from '../context/chat.js';
import type { ChatModel, ReplyPartType } from '../models/chat.js';

interface ReplyPart {
  type: ReplyPartType;
  content: string;
}

export type ChatUpdate =
  | { type: 'compactionStarted'; beforeTokens: number }
  | { type: 'compactionFinished'; succeeded: boolean; afterTokens?: number; error?: unknown }
  | { type: 'usage'; usage: ChatUsage }
  | { type: 'replyStarted' }
  | { type: 'modelUsage'; totalTokens: number }
  | { type: 'delta'; partType: ReplyPartType; text: string; parts: ReplyPart[] };

interface ChatInput {
  conversationId: string;
  context: ChatContext;
  summaries: SummaryStore;
  signal: AbortSignal;
  emit(update: ChatUpdate): void;
}

type ReusableUsage = Omit<UsageBaseline, 'messageNo'>;

export class ChatContextTooLongError extends Error {}

export class ChatAgent {
  private readonly model: ChatModel;
  private readonly budget: ReturnType<typeof getChatBudget>;
  private readonly baselines = new Map<string, UsageBaseline>();

  constructor(model: ChatModel, limits: ChatLimits) {
    this.model = model;
    this.budget = getChatBudget(limits);
  }

  get available() {
    return this.model.available ?? true;
  }

  getUsage(conversationId: string | undefined, context: ChatContext): ChatUsage {
    const baseline = conversationId ? this.baselines.get(conversationId) : undefined;
    return {
      lastTotalTokens: context.lastTotalTokens,
      usedTokens: usedTokens(context, baseline),
      ...this.budget,
    };
  }

  forgetUsage(conversationId: string) {
    this.baselines.delete(conversationId);
  }

  recordUsage(conversationId: string, messageNo: number, usage: ReusableUsage) {
    this.forgetUsage(conversationId);
    this.baselines.set(conversationId, { ...usage, messageNo });
    if (this.baselines.size > 16) {
      const oldest = this.baselines.keys().next().value;
      if (oldest) this.forgetUsage(oldest);
    }
  }

  async generate({ conversationId, context, summaries, signal, emit }: ChatInput): Promise<ReusableUsage | undefined> {
    signal.throwIfAborted();
    let usage = this.getUsage(conversationId, context);
    if (usage.usedTokens >= usage.compactThresholdTokens) {
      emit({ type: 'compactionStarted', beforeTokens: usage.usedTokens });
      emit({ type: 'usage', usage });
      try {
        const compacted = await compactHistory({
          context, threshold: usage.compactThresholdTokens, model: this.model, summaries, signal,
        });
        signal.throwIfAborted();
        if (compacted) {
          this.forgetUsage(conversationId);
          context = { ...context, ...compacted };
        }
        usage = this.getUsage(conversationId, context);
        emit({ type: 'compactionFinished', afterTokens: usage.usedTokens,
          succeeded: usage.usedTokens < usage.compactThresholdTokens });
      } catch (error) {
        signal.throwIfAborted();
        emit({ type: 'compactionFinished', succeeded: false, error });
      }
    }

    signal.throwIfAborted();
    emit({ type: 'usage', usage });
    if (usage.usedTokens >= usage.inputBudgetTokens) {
      throw new ChatContextTooLongError('Chat input budget exceeded');
    }
    emit({ type: 'replyStarted' });

    const reply = { markdown: '', reasoning: '' };
    let clipped = false;
    let contextTokens: number | undefined;
    for await (const update of this.model.stream(assemble(context.summary, context.history), signal)) {
      signal.throwIfAborted();
      if (update.type === 'usage') {
        // 本轮实测用量用于保存记录，可复用用量单独作为后续估算基数。
        contextTokens = update.contextTokens;
        emit({ type: 'modelUsage', totalTokens: update.totalTokens });
        continue;
      }

      const { partType } = update;
      const text = update.text.slice(0, 32000 - reply[partType].length);
      clipped ||= text.length !== update.text.length;
      if (!text) continue;
      reply[partType] += text;
      const parts: ReplyPart[] = [];
      if (reply.reasoning) parts.push({ type: 'reasoning', content: reply.reasoning });
      if (reply.markdown) parts.push({ type: 'markdown', content: reply.markdown });
      emit({ type: 'delta', partType, text, parts });
    }

    signal.throwIfAborted();
    if (!reply.markdown.trim()) throw new Error('Empty model reply');
    // 下一轮只回放正文。带推理或被本地长度上限裁剪的回复需要重新估算。
    if (contextTokens !== undefined && !reply.reasoning && !clipped) {
      return { summaryUuid: context.summary?.uuid, tokens: contextTokens };
    }
  }
}
