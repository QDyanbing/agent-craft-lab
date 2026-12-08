/** 上下文栈提供给模型的统一消息。 */
export interface ModelMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

/** 保存一轮请求的有序消息，每次组装创建一个实例。 */
export class ContextStack {
  private readonly messages: ModelMessage[] = [];

  /** 跳过空正文。和末尾角色相同时追加正文，否则添加一个消息项。 */
  add({ role, content }: ModelMessage): void {
    if (!content.trim()) return;

    const previous = this.messages.at(-1);
    if (previous?.role === role) {
      previous.content += '\n\n' + content;
      return;
    }

    this.messages.push({ role, content });
  }

  /** 读取当前消息的只读视图，通过 add 更新内容。 */
  get(): readonly Readonly<ModelMessage>[] {
    return this.messages;
  }
}
