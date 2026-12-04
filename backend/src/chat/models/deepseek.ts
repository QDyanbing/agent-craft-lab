import type { ChatModel, ModelMessage, ModelUpdate } from './chat.js';

const chatModel = 'deepseek-flash';
export const deepSeekContextWindow = 1_048_576;
export const deepSeekReplyMaxTokens = 4096;
const summaryMaxTokens = 2048;

interface ModelChoice {
  finish_reason?: string;
  message?: { content?: string };
  delta?: { content?: string | null; reasoning_content?: string | null };
}

interface Completion {
  choices?: ModelChoice[];
  usage?: { total_tokens?: number };
  error?: unknown;
}

export class DeepSeek implements ChatModel {
  private readonly apiKey: string;

  constructor(apiKey = '') {
    this.apiKey = apiKey.trim();
  }

  get available() {
    return Boolean(this.apiKey);
  }

  private async request(messages: ModelMessage[], signal: AbortSignal, stream: boolean, json = false) {
    if (!this.available) throw new Error('DeepSeek API key is required');
    const response = await fetch('https://api.deepseek.com/chat/completions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${this.apiKey}` },
      signal: AbortSignal.any([signal, AbortSignal.timeout(120_000)]),
      body: JSON.stringify({
        model: chatModel,
        messages,
        thinking: { type: stream ? 'enabled' : 'disabled' },
        max_tokens: stream ? deepSeekReplyMaxTokens : summaryMaxTokens,
        ...(stream ? { stream: true, stream_options: { include_usage: true }, reasoning_effort: 'low' } : {}),
        ...(json ? { response_format: { type: 'json_object' } } : {}),
      }),
    });
    if (!response.ok || !response.body) {
      await response.body?.cancel();
      throw new Error(`DeepSeek HTTP ${response.status}`);
    }
    return response;
  }

  async complete(messages: ModelMessage[], signal: AbortSignal, json = false) {
    const response = await this.request(messages, signal, false, json);
    const result = (await response.json()) as Completion;
    const choice = result.choices?.[0];
    return { finishReason: choice?.finish_reason, message: { content: choice?.message?.content } };
  }

  async *stream(messages: ModelMessage[], signal: AbortSignal): AsyncGenerator<ModelUpdate> {
    const response = await this.request(messages, signal, true);
    const reader = response.body!.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    try {
      while (true) {
        const chunk = await reader.read();
        if (chunk.done) throw new Error('Incomplete DeepSeek stream');
        const lines = (buffer + decoder.decode(chunk.value, { stream: true })).split(/\r?\n/);
        buffer = lines.pop() ?? '';
        for (const line of lines) {
          if (!line.startsWith('data:')) continue;
          const data = line.slice(5).trim();
          if (!data) continue;
          if (data === '[DONE]') return;
          const event = JSON.parse(data) as Completion;
          if (event.error) throw new Error('DeepSeek reported a stream error');
          const total = event.usage?.total_tokens;
          if (typeof total === 'number' && Number.isSafeInteger(total) && total >= 0) {
            yield { type: 'usage', totalTokens: total };
          }
          const delta = event.choices?.[0]?.delta;
          if (delta?.reasoning_content) yield { type: 'delta', partType: 'reasoning', text: delta.reasoning_content };
          if (delta?.content) yield { type: 'delta', partType: 'markdown', text: delta.content };
        }
      }
    } finally {
      await reader.cancel().catch(() => undefined);
      reader.releaseLock();
    }
  }
}
