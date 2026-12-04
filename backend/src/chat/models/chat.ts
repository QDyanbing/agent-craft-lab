/** 聊天和摘要共用的输入消息。适配器负责转换成厂商请求。 */
export interface ModelMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

/** 单次生成的正文和结束状态。达到输出上限时，正文可能只生成了一部分。 */
export interface ModelCompletion {
  status: 'completed' | 'truncated' | 'failed';
  text: string;
}

export type ModelOutputFormat = 'text' | 'json';

export type ReplyPartType = 'markdown' | 'reasoning';

/** 流式回复由正文增量、推理增量和用量事件组成。 */
export type ModelUpdate =
  | { type: 'delta'; partType: ReplyPartType; text: string }
  // totalTokens 是本次实测用量。contextTokens 可作为下一轮附加新消息前的用量基数。
  | { type: 'usage'; totalTokens: number; contextTokens?: number };

/** 启动时解析出的模型参数。流式回复和单次生成使用各自的输出预算。 */
export interface ModelOptions {
  apiKey: string;
  model: string;
  replyMaxTokens: number;
  completionMaxTokens: number;
}

/** 聊天执行和上下文压缩依赖的统一接口。 */
export interface ChatModel {
  readonly available?: boolean;
  /** 请求普通文本或 JSON，两种格式的正文均以字符串返回。 */
  complete(messages: readonly ModelMessage[], signal: AbortSignal, format?: ModelOutputFormat): Promise<ModelCompletion>;
  /** 达到输出上限时可以保留已收到的正文。上游失败或连接中断时抛出异常。 */
  stream(messages: readonly ModelMessage[], signal: AbortSignal): AsyncIterable<ModelUpdate>;
}
