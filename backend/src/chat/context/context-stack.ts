import type { ChatSummary } from './summary.js';

/** 组装前从聊天记录读取的消息。 */
export interface ContextMessage {
  messageNo: number;
  role: 'USER' | 'ASSISTANT';
  content: readonly { type: 'text' | 'markdown' | 'reasoning' | 'answer'; content: string }[];
}

export type ModelMessageRole =
  | "system" // 系统提示词，说明模型应遵循的指令。
  | "user" // 用户的聊天消息，或生成与审查摘要时的输入资料。
  | "assistant"; // 助手的历史回复和已采用的对话摘要。

/** 上下文栈提供给模型的统一消息。 */
export interface ModelMessage {
  role: ModelMessageRole;
  content: string;
}

/** 保存一轮请求的有序消息，每次组装创建一个实例。 */
export class ContextStack {
  private readonly messages: ModelMessage[] = [];

  addSystemMessage(content: string): void {
    this.messages.push({ role: 'system', content });
  }

  /** 有非空摘要时，按独立的 assistant 消息回放。 */
  addSummaryMessage(summary?: ChatSummary): void {
    const content = summary?.content;
    if (!content) return;

    this.addAssistantMessage('历史对话摘要\n' + content);
  }

  /** 按顺序添加历史正文，只合并本次传入的相邻同角色消息。 */
  addHistoryMessages(history: readonly ContextMessage[]): void {
    const historyStart = this.messages.length;
    for (const message of history) {
      const content = textForModel(message);
      if (!content) continue;

      const role = message.role === 'USER' ? 'user' : 'assistant';
      const previous = this.messages.at(-1);
      if (this.messages.length > historyStart && previous?.role === role) {
        previous.content += '\n\n' + content;
        continue;
      }

      if (role === 'user') {
        this.addUserMessage(content);
      } else {
        this.addAssistantMessage(content);
      }
    }
  }

  /** 读取当前消息的只读视图。 */
  get(): readonly Readonly<ModelMessage>[] {
    return this.messages;
  }

  private addUserMessage(content: string): void {
    this.messages.push({ role: 'user', content });
  }

  private addAssistantMessage(content: string): void {
    this.messages.push({ role: 'assistant', content });
  }
}

/** 提取可回放的正文。组装聊天、估算新增消息和生成摘要共用这一规则。 */
export function textForModel(message: ContextMessage) {
  return message.content
    .filter((part) => part.type !== 'reasoning')
    .map(({ content }) => content)
    .join('\n');
}
