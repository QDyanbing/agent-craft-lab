import i18n from '@/i18n';

export class SSERequestError extends Error {}

export async function SSERequest<TData>(url: string, data: TData, signal?: AbortSignal) {
  let response: Response;
  try {
    response = await fetch(`${import.meta.env.VITE_API_BASE_URL ?? ''}${url}`, {
      method: 'POST',
      headers: { Accept: 'text/event-stream', 'Content-Type': 'application/json' },
      body: JSON.stringify(data),
      signal,
    });
  } catch (cause) {
    if (signal?.aborted) throw cause;
    throw new SSERequestError(i18n.t('request.networkError', { ns: 'common' }), { cause });
  }

  if (!response.ok) throw new SSERequestError(await getErrorMessage(response));

  const type = response.headers.get('Content-Type')?.split(';')[0]?.trim();
  if (type !== 'text/event-stream' || !response.body) {
    await response.body?.cancel();
    throw new SSERequestError(i18n.t('request.invalidResponse', { ns: 'common' }));
  }

  return response.body.pipeThrough(new TextDecoderStream()).pipeThrough(parseEvents()).getReader();
}

async function getErrorMessage(response: Response) {
  const data: { errorKey?: unknown; errorMessage?: unknown; message?: unknown } | null =
    await response.json().catch(() => null);
  const key = data?.errorKey;
  if (typeof key === 'string' && i18n.exists(key)) return i18n.t(key);
  if (typeof data?.errorMessage === 'string') return data.errorMessage;
  if (typeof data?.message === 'string') return data.message;

  const { status } = response;
  if (status >= 500) return i18n.t('request.serverError', { ns: 'common' });
  return i18n.t('request.failed', { ns: 'common', status });
}

function parseEvents() {
  let buffer = '';
  let data: string[] = [];

  return new TransformStream<string, string>({
    transform(chunk, stream) {
      const lines = (buffer + chunk).split(/\r?\n/);
      buffer = lines.pop() ?? '';
      for (const line of lines) {
        if (line.startsWith('data:')) {
          data.push(line.slice(5).replace(/^ /, ''));
        } else if (line === '' && data.length) {
          stream.enqueue(data.join('\n'));
          data = [];
        }
      }
    },
  });
}
