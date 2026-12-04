import type { ChatModel, ModelCompletion, ModelMessage, ModelOptions, ModelOutputFormat, ModelUpdate } from './chat.js';
import { readEventStream, requestModel } from './http.js';

interface OpenAIResponse {
  status?: string;
  incomplete_details?: { reason?: string } | null;
  output?: { type: string; content?: { type: string; text?: string }[] }[];
  usage?: { total_tokens?: number; output_tokens_details?: { reasoning_tokens?: number } } | null;
}

interface OpenAIEvent {
  type: string;
  delta?: string;
  response?: OpenAIResponse;
}

/** OpenAI Responses API 适配器。厂商字段仅在类内使用。 */
export class OpenAI implements ChatModel {
  constructor(private readonly options: ModelOptions, private readonly reasoningSummary = false) {}

  get available() {
    return Boolean(this.options.apiKey);
  }

  /** 将消息列表和输出格式转换成 Responses API 请求。每次请求由服务端提供历史。 */
  private toRequestBody(messages: readonly ModelMessage[], stream: boolean, format: ModelOutputFormat) {
    const { model, replyMaxTokens, completionMaxTokens } = this.options;
    return {
      model,
      input: messages,
      store: false,
      stream,
      max_output_tokens: stream ? replyMaxTokens : completionMaxTokens,
      ...(stream && this.reasoningSummary && { reasoning: { summary: 'auto' } }),
      ...(format === 'json' && { text: { format: { type: 'json_object' } } }),
    };
  }

  private request(messages: readonly ModelMessage[], signal: AbortSignal, stream: boolean, format: ModelOutputFormat = 'text') {
    if (!this.available) throw new Error('OpenAI API key is required');
    return requestModel('OpenAI', 'https://api.openai.com/v1/responses',
      { Authorization: `Bearer ${this.options.apiKey}` }, this.toRequestBody(messages, stream, format), signal);
  }

  /** 达到输出上限归为截断，其他未完成原因归为失败。 */
  private toStatus(result?: OpenAIResponse): ModelCompletion['status'] {
    if (result?.status === 'completed') return 'completed';
    if (result?.status === 'incomplete' && result.incomplete_details?.reason === 'max_output_tokens') return 'truncated';
    return 'failed';
  }

  /** 按模型返回顺序拼接消息里的正文片段。 */
  private toCompletion(result: OpenAIResponse): ModelCompletion {
    const text = result.output?.filter(({ type }) => type === 'message')
      .flatMap((item) => item.content ?? []).filter(({ type, text }) => type === 'output_text' && typeof text === 'string')
      .map((part) => part.text).join('') ?? '';
    return { status: this.toStatus(result), text };
  }

  /** 正文和拒答作为可见消息，推理摘要作为单独的增量。 */
  private toDelta(event: OpenAIEvent): ModelUpdate | undefined {
    if (typeof event.delta !== 'string' || !event.delta) return;
    switch (event.type) {
      case 'response.output_text.delta':
      case 'response.refusal.delta':
        return { type: 'delta', partType: 'markdown', text: event.delta };
      case 'response.reasoning_summary_text.delta':
        return { type: 'delta', partType: 'reasoning', text: event.delta };
    }
  }

  /** 保留实测总用量，只有明确没有推理 token 时才交给上层作为复用基数。 */
  private toUsage(usage: OpenAIResponse['usage']): ModelUpdate | undefined {
    const totalTokens = usage?.total_tokens;
    if (typeof totalTokens !== 'number' || !Number.isSafeInteger(totalTokens) || totalTokens < 0) return;
    const replayable = usage?.output_tokens_details?.reasoning_tokens === 0;
    return { type: 'usage', totalTokens, ...(replayable && { contextTokens: totalTokens }) };
  }

  async complete(messages: readonly ModelMessage[], signal: AbortSignal, format?: ModelOutputFormat) {
    const response = await this.request(messages, signal, false, format);
    return this.toCompletion(await response.json() as OpenAIResponse);
  }

  /** 正常结束由 Responses 终态事件确认，提前断流抛出异常。 */
  async *stream(messages: readonly ModelMessage[], signal: AbortSignal): AsyncGenerator<ModelUpdate> {
    const response = await this.request(messages, signal, true);
    for await (const data of readEventStream(response.body)) {
      const payload = data.trim();
      if (!payload) continue;
      if (payload === '[DONE]') break;
      const event = JSON.parse(payload) as OpenAIEvent;
      switch (event.type) {
        case 'response.completed':
        case 'response.incomplete':
        case 'response.failed': {
          const usage = this.toUsage(event.response?.usage);
          if (usage) yield usage;
          if (event.type === 'response.completed' || this.toStatus(event.response) === 'truncated') return;
          throw new Error('OpenAI reported an incomplete or failed response');
        }
        case 'error':
          throw new Error('OpenAI reported a stream error');
        default: {
          const delta = this.toDelta(event);
          if (delta) yield delta;
        }
      }
    }
    throw new Error('Incomplete OpenAI stream');
  }
}
