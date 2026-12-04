import type { ChatModel, ModelCompletion, ModelMessage, ModelOptions, ModelOutputFormat, ModelUpdate } from './chat.js';
import { readEventStream, requestModel } from './http.js';

interface ModelChoice {
  finish_reason?: string | null;
  message?: { content?: string | null };
  delta?: { content?: string | null; reasoning_content?: string | null };
}

interface Completion {
  choices?: ModelChoice[];
  usage?: { total_tokens?: number; completion_tokens_details?: { reasoning_tokens?: number; safety_tokens?: number } } | null;
  error?: unknown;
}

/** DeepSeek Chat Completions 适配器。厂商字段仅在类内使用。 */
export class DeepSeek implements ChatModel {
  constructor(private readonly options: ModelOptions) {}

  get available() {
    return Boolean(this.options.apiKey);
  }

  /** 流式聊天开启思考和用量回传，单次生成关闭思考。 */
  private toRequestBody(messages: readonly ModelMessage[], stream: boolean, format: ModelOutputFormat) {
    const { model, replyMaxTokens, completionMaxTokens } = this.options;
    return {
      model,
      messages,
      thinking: { type: stream ? 'enabled' : 'disabled' },
      max_tokens: stream ? replyMaxTokens : completionMaxTokens,
      ...(stream ? { stream: true, stream_options: { include_usage: true }, reasoning_effort: 'low' } : {}),
      ...(format === 'json' && { response_format: { type: 'json_object' } }),
    };
  }

  private request(messages: readonly ModelMessage[], signal: AbortSignal, stream: boolean, format: ModelOutputFormat = 'text') {
    if (!this.available) throw new Error('DeepSeek API key is required');
    return requestModel('DeepSeek', 'https://api.deepseek.com/chat/completions',
      { Authorization: `Bearer ${this.options.apiKey}` }, this.toRequestBody(messages, stream, format), signal);
  }

  /** 将厂商的结束原因转换为上层可识别的结束状态。 */
  private toStatus(reason: ModelChoice['finish_reason']): ModelCompletion['status'] {
    if (reason === 'stop') return 'completed';
    if (reason === 'length') return 'truncated';
    return 'failed';
  }

  /** 从首个候选回复提取单次生成的正文和结束状态。 */
  private toCompletion(result: Completion): ModelCompletion {
    const choice = result.choices?.[0];
    const content = choice?.message?.content;
    return { status: this.toStatus(choice?.finish_reason), text: typeof content === 'string' ? content : '' };
  }

  /** 一个流式事件可以带有正文、推理或用量，逐项转换成统一事件。 */
  private *toUpdates(event: Completion): Generator<ModelUpdate> {
    const delta = event.choices?.[0]?.delta;
    if (typeof delta?.reasoning_content === 'string' && delta.reasoning_content) {
      yield { type: 'delta', partType: 'reasoning', text: delta.reasoning_content };
    }
    if (typeof delta?.content === 'string' && delta.content) {
      yield { type: 'delta', partType: 'markdown', text: delta.content };
    }

    const totalTokens = event.usage?.total_tokens;
    if (typeof totalTokens === 'number' && Number.isSafeInteger(totalTokens) && totalTokens >= 0) {
      const details = event.usage?.completion_tokens_details;
      // 推理和安全审查用量计入本次总量，下一轮回放正文时不会带上这部分。
      const replayable = !details?.reasoning_tokens && !details?.safety_tokens;
      yield { type: 'usage', totalTokens, ...(replayable && { contextTokens: totalTokens }) };
    }
  }

  async complete(messages: readonly ModelMessage[], signal: AbortSignal, format?: ModelOutputFormat) {
    const response = await this.request(messages, signal, false, format);
    return this.toCompletion(await response.json() as Completion);
  }

  /** 读取增量直到收到 [DONE]。连接提前关闭或上游失败时抛出异常。 */
  async *stream(messages: readonly ModelMessage[], signal: AbortSignal): AsyncGenerator<ModelUpdate> {
    const response = await this.request(messages, signal, true);
    for await (const data of readEventStream(response.body)) {
      const payload = data.trim();
      if (!payload) continue;
      if (payload === '[DONE]') return;
      const event = JSON.parse(payload) as Completion;
      yield* this.toUpdates(event);

      const reason = event.choices?.[0]?.finish_reason;
      if (event.error || (reason && this.toStatus(reason) === 'failed')) {
        throw new Error('DeepSeek reported a stream error');
      }
    }
    throw new Error('Incomplete DeepSeek stream');
  }
}
