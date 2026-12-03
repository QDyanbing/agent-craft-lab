import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { SSERequest, SSERequestError } from './sseRequest';

vi.mock('@/i18n', () => ({
  default: {
    exists: (key: string) => key === 'questionnaireAnswer:chat.unavailable',
    t: (key: string) => (key === 'questionnaireAnswer:chat.unavailable' ? 'AI 答题尚未配置' : key),
  },
}));

const fetchMock = vi.fn();

describe('SSE 请求', () => {
  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubEnv('VITE_API_BASE_URL', '');
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  test('连接关闭前交付完整事件，并正确解码跨分片的字符', async () => {
    let controller!: ReadableStreamDefaultController<Uint8Array>;
    const stream = new ReadableStream<Uint8Array>({
      start(source) {
        controller = source;
      },
    });
    fetchMock.mockResolvedValue(
      new Response(stream, { headers: { 'Content-Type': 'text/event-stream; charset=utf-8' } }),
    );
    const reader = await SSERequest('/api/chat', { messages: [] });
    const encoder = new TextEncoder();
    const prefix = 'data: {"delta":"';
    const frame = encoder.encode(`${prefix}你好"}\r\n\r\n`);
    controller.enqueue(frame.slice(0, prefix.length + 1));
    controller.enqueue(frame.slice(prefix.length + 1));

    await expect(reader.read()).resolves.toEqual({ value: '{"delta":"你好"}', done: false });
    controller.enqueue(encoder.encode('data: {"done":true}\n\n'));
    controller.close();

    await expect(reader.read()).resolves.toEqual({ value: '{"done":true}', done: false });
    await expect(reader.read()).resolves.toMatchObject({ done: true });
    reader.releaseLock();
    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(new Headers(init.headers).get('Accept')).toBe('text/event-stream');
  });

  test('取消 reader 时取消底层流', async () => {
    const cancel = vi.fn();
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode('data: first\n\n'));
      },
      cancel,
    });
    fetchMock.mockResolvedValue(
      new Response(stream, { headers: { 'Content-Type': 'text/event-stream' } }),
    );

    const reader = await SSERequest('/api/chat', { messages: [] });
    await expect(reader.read()).resolves.toEqual({ value: 'first', done: false });
    await reader.cancel();
    reader.releaseLock();
    await vi.waitFor(() => expect(cancel).toHaveBeenCalledOnce());
  });

  test('流建立失败时使用后端错误码对应的文案', async () => {
    fetchMock.mockResolvedValue(
      Response.json({ errorKey: 'questionnaireAnswer:chat.unavailable' }, { status: 503 }),
    );

    await expect(SSERequest('/api/chat', { messages: [] })).rejects.toEqual(
      new SSERequestError('AI 答题尚未配置'),
    );
  });
});
