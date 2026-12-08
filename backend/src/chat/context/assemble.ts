import { chatReplyPrompt } from '../prompts/chat-reply.js';
import { ContextStack, type ContextMessage } from './context-stack.js';
import type { ChatSummary } from './summary.js';

/** 组装回复上下文和估算用量所需的会话数据。 */
export interface ChatContext {
  summary?: ChatSummary;
  history: readonly ContextMessage[];
  lastTotalTokens: number | null;
}

/** 按系统提示词、已采用摘要、原始历史的顺序组装模型输入。 */
export function assemble(history: readonly ContextMessage[], summary?: ChatSummary) {
  // 1. 为本轮模型请求创建空的上下文栈。
  const contextStack = new ContextStack();

  // 2. 将固定系统提示词作为第一条 system 消息。
  contextStack.addSystemMessage(chatReplyPrompt);

  // 3. 将已采用的摘要单独添加为历史消息。
  contextStack.addSummaryMessage(summary);

  // 4. 按历史顺序提取正文，分别添加用户消息和助手消息。
  contextStack.addHistoryMessages(history);

  // 5. 返回有序消息数组，供用量估算和模型调用。
  return contextStack.get();
}
