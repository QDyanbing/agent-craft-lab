import assert from 'node:assert/strict';
import test from 'node:test';
import { DeepSeek } from '../dist/chat/models/deepseek.js';

const messages = [{ role: 'system', content: '以 JSON 回复' }, { role: 'user', content: '你好' }];

function mockResponse(t, expectedUrl, expectedKey, respond) {
  t.mock.method(globalThis, 'fetch', async (url, request) => {
    assert.equal(url, expectedUrl);
    assert.equal(request.method, 'POST');
    assert.equal(request.headers.Authorization, `Bearer ${expectedKey}`);
    return respond(JSON.parse(request.body));
  });
}

test('DeepSeek 转换请求、流式回复和 JSON 生成结果', async (t) => {
  const model = new DeepSeek({ model: 'deepseek-v4-pro', apiKey: 'deepseek-key',
    replyMaxTokens: 4096, completionMaxTokens: 2048 });
  mockResponse(t, 'https://api.deepseek.com/chat/completions', 'deepseek-key', (body) => {
    assert.equal(body.model, 'deepseek-v4-pro');
    assert.deepEqual(body.messages, messages);
    if (!body.stream) {
      assert.deepEqual(body.thinking, { type: 'disabled' });
      assert.deepEqual(body.response_format, { type: 'json_object' });
      return Response.json({ choices: [{
        finish_reason: 'stop', message: { content: '{"uncertain":false,"issues":[]}' },
      }] });
    }
    assert.deepEqual(body.stream_options, { include_usage: true });
    return new Response([
      'data: {"choices":[{"delta":{"reasoning_content":"问候"}}]}', '',
      'data: {"choices":[{"delta":{"content":"你好"}}]}', '',
      'data: {"choices":[{"finish_reason":"stop"}],"usage":{"total_tokens":34,"completion_tokens_details":{"reasoning_tokens":7}}}',
      '', 'data: [DONE]', '', '',
    ].join('\n'));
  });
  const { signal } = new AbortController();
  assert.deepEqual(await Array.fromAsync(model.stream(messages, signal)), [
    { type: 'delta', partType: 'reasoning', text: '问候' },
    { type: 'delta', partType: 'markdown', text: '你好' },
    { type: 'usage', totalTokens: 34 },
  ]);
  assert.deepEqual(await model.complete(messages, signal, 'json'), {
    status: 'completed', text: '{"uncertain":false,"issues":[]}',
  });
});
