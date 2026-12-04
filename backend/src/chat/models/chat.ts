export interface ModelMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface TextCompletion {
  finishReason?: string;
  message: { content?: string };
}

export type ReplyPartType = 'markdown' | 'reasoning';

export type ModelUpdate =
  | { type: 'delta'; partType: ReplyPartType; text: string }
  | { type: 'usage'; totalTokens: number };

export interface ChatModel {
  readonly available?: boolean;
  complete(messages: ModelMessage[], signal: AbortSignal, json?: boolean): Promise<TextCompletion>;
  stream(messages: ModelMessage[], signal: AbortSignal): AsyncIterable<ModelUpdate>;
}
