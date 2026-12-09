import { chatReplyPrompt } from '../prompts/chat-reply.js';
import { contextSummaryPrompt } from '../prompts/context-summary.js';
import { contextSummaryReviewPrompt } from '../prompts/context-summary-review.js';
import { ContextStack, type ContextMessage } from './context-stack.js';
import type { ChatSummary } from './summary.js';

/** 组装回复上下文和估算用量所需的会话数据。 */
export interface ChatContext {
  summary?: ChatSummary;
  history: readonly ContextMessage[];
  lastTotalTokens: number | null;
}

type ContextInput = Pick<ChatContext, 'history' | 'summary'> & (
  | { type: 'chat' }
  | { type: 'summary' }
  | { type: 'review'; candidate: string }
);

const prompts = {
  chat: chatReplyPrompt,
  summary: contextSummaryPrompt,
  review: contextSummaryReviewPrompt,
};

/** 根据任务类型和历史数据创建本次模型请求的消息数组。 */
export function createContext(request: ContextInput) {
  // 1. 为本次模型请求创建空的上下文栈。
  const stack = new ContextStack();

  // 2. 将当前任务的系统提示词放在第一条消息。
  stack.addSystemMessage(prompts[request.type]);

  // 3. 有已采用的历史摘要时，将它作为一条独立消息加入上下文。
  stack.addSummaryMessage(request.summary);

  // 4. 按原有顺序和角色加入本次传入的历史消息。
  stack.addHistoryMessages(request.history);

  // 5. 审查时，在历史之后单独附上待核对的候选摘要。
  if (request.type === 'review') {
    stack.addUserMessage('待审查的候选摘要\n' + request.candidate);
  }

  // 6. 取出按顺序排列的模型消息。
  return stack.get();
}
