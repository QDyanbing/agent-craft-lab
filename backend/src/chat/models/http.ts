/** 发送模型 JSON 请求。调用方取消或请求超时都会中止连接。 */
export async function requestModel(provider: string, url: string, headers: Record<string, string>,
  body: object, signal: AbortSignal): Promise<Response & { body: ReadableStream<Uint8Array> }> {
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    signal: AbortSignal.any([signal, AbortSignal.timeout(120_000)]),
    body: JSON.stringify(body),
  });
  if (!response.ok || !response.body) {
    await response.body?.cancel();
    throw new Error(`${provider} HTTP ${response.status}`);
  }
  return response as Response & { body: ReadableStream<Uint8Array> };
}

/** 将字节流拆成完整的 SSE data 事件，事件内容交给适配器解释。 */
export async function* readEventStream(body: ReadableStream<Uint8Array>) {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let data: string[] = [];
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) return;
      // UTF-8 字符和换行可能分在不同数据块，分别保留解码状态和未读完的行。
      const lines = (buffer + decoder.decode(value, { stream: true })).split(/\r?\n/);
      buffer = lines.pop() ?? '';
      for (const line of lines) {
        if (line.startsWith('data:')) {
          data.push(line.slice(5).replace(/^ /, ''));
        } else if (line === '' && data.length) {
          // 空行结束一个事件，同一事件的多条 data 行用换行拼接。
          yield data.join('\n');
          data = [];
        }
      }
    }
  } finally {
    // 适配器收到厂商的结束事件后可以提前退出，此处负责释放网络流。
    await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}
