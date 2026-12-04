import assert from 'node:assert/strict';
import test from 'node:test';
import { getChatBudget } from '../dist/chat/context/chat.js';
import { configureChatModel } from '../dist/chat/models/config.js';
import { DeepSeek } from '../dist/chat/models/deepseek.js';
import { OpenAI } from '../dist/chat/models/openai.js';

const messages = [{ role: 'system', content: '以 JSON 回复' }, { role: 'user', content: '你好' }];

function mockResponse(t, expectedUrl, expectedKey, respond) {
  t.mock.method(globalThis, 'fetch', async (url, request) => {
    assert.equal(url, expectedUrl);
    assert.equal(request.method, 'POST');
    assert.equal(request.headers.Authorization, `Bearer ${expectedKey}`);
    return respond(JSON.parse(request.body));
  });
}

test('配置选择服务商和模型窗口，并隔离各自的 API key', () => {
  const deepseek = configureChatModel({ AGENT_API_KEY: 'legacy-key' });
  assert.ok(deepseek.model instanceof DeepSeek);
  assert.equal(deepseek.model.available, true);
  assert.equal(deepseek.limits.modelWindowTokens, 1_048_576);
  assert.equal(deepseek.limits.replyMaxTokens, 4096);

  const openai = configureChatModel({
    AGENT_PROVIDER: 'openai', AGENT_MODEL: 'gpt-6.2-sol', AGENT_API_KEY: 'legacy-key',
  });
  assert.ok(openai.model instanceof OpenAI);
  assert.equal(openai.model.available, false);
  assert.equal(getChatBudget(openai.limits).inputBudgetTokens, 921_744);

  for (const name of ['anthropic', 'gemini']) {
    assert.throws(() => configureChatModel({ AGENT_PROVIDER: name }), /not implemented/);
  }
  assert.throws(() => configureChatModel({ AGENT_PROVIDER: 'wrong-provider' }), /Unknown AGENT_PROVIDER/);
  assert.throws(() => configureChatModel({ AGENT_MODEL: 'another-model' }), /AGENT_MODEL_CONTEXT_WINDOW/);
  assert.equal(configureChatModel({ AGENT_MODEL: 'another-model', AGENT_MODEL_CONTEXT_WINDOW: '8000' })
    .limits.modelWindowTokens, 8000);
});

test('DeepSeek 转换请求、流式回复和 JSON 生成结果', async (t) => {
  const { model } = configureChatModel({
    AGENT_MODEL: 'deepseek-v4-pro', DEEPSEEK_API_KEY: 'deepseek-key', AGENT_API_KEY: 'legacy-key',
  });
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

test('OpenAI 使用 Responses API，支持流式回复、推理摘要和摘要审查', async (t) => {
  const { model } = configureChatModel({
    AGENT_PROVIDER: 'openai', AGENT_MODEL: 'gpt-5.4-mini', OPENAI_API_KEY: 'openai-key',
    AGENT_OPENAI_REASONING_SUMMARY: '1', AGENT_REPLY_MAX_TOKENS: '1000',
  });
  mockResponse(t, 'https://api.openai.com/v1/responses', 'openai-key', (body) => {
    assert.equal(body.model, 'gpt-5.4-mini');
    assert.deepEqual(body.input, messages);
    assert.equal(body.store, false);
    assert.equal(body.max_output_tokens, 1000);
    if (!body.stream) {
      assert.deepEqual(body.text, { format: { type: 'json_object' } });
      return Response.json({ status: 'completed', output: [
        { type: 'reasoning' },
        { type: 'message', content: [{ type: 'output_text', text: '{"uncertain":false,"issues":[]}' }] },
      ] });
    }
    assert.deepEqual(body.reasoning, { summary: 'auto' });
    const frames = [
      'event: response.reasoning_summary_text.delta',
      'data: {"type":"response.reasoning_summary_text.delta","delta":"问候"}', '',
      'data: {"type":"response.output_text.delta",', 'data: "delta":"你好"}', '',
      'data: {"type":"response.completed","response":{"usage":{"total_tokens":42,"output_tokens_details":{"reasoning_tokens":7}}}}',
      '', '',
    ].join('\r\n');
    const encoded = new TextEncoder().encode(frames);
    const splitAt = Buffer.byteLength(frames.slice(0, frames.indexOf('问候'))) + 1;
    return new Response(new ReadableStream({ start(controller) {
      controller.enqueue(encoded.subarray(0, splitAt));
      controller.enqueue(encoded.subarray(splitAt));
      controller.close();
    } }));
  });
  const { signal } = new AbortController();
  assert.deepEqual(await Array.fromAsync(model.stream(messages, signal)), [
    { type: 'delta', partType: 'reasoning', text: '问候' },
    { type: 'delta', partType: 'markdown', text: '你好' },
    { type: 'usage', totalTokens: 42 },
  ]);
  assert.deepEqual(await model.complete(messages, signal, 'json'), {
    status: 'completed', text: '{"uncertain":false,"issues":[]}',
  });
});

test('达到输出上限时，两种模型流式保留正文，单次生成返回截断状态', async (t) => {
  const cases = [
    {
      provider: 'deepseek', key: 'DEEPSEEK_API_KEY', url: 'https://api.deepseek.com/chat/completions',
      completion: { choices: [{ finish_reason: 'length', message: { content: '部分回复' } }] },
      events: [{ choices: [{ delta: { content: '部分回复' } }] }, { choices: [{ finish_reason: 'length' }] }, '[DONE]'],
    },
    {
      provider: 'openai', key: 'OPENAI_API_KEY', url: 'https://api.openai.com/v1/responses',
      completion: { status: 'incomplete', incomplete_details: { reason: 'max_output_tokens' },
        output: [{ type: 'message', content: [{ type: 'output_text', text: '部分回复' }] }] },
      events: [{ type: 'response.output_text.delta', delta: '部分回复' }, { type: 'response.incomplete',
        response: { status: 'incomplete', incomplete_details: { reason: 'max_output_tokens' } } }],
    },
  ];
  for (const { provider, key, url, completion, events } of cases) {
    await t.test(provider, async (subtest) => {
      const { model } = configureChatModel({ AGENT_PROVIDER: provider, [key]: 'fake-key' });
      mockResponse(subtest, url, 'fake-key', (body) => {
        if (!body.stream) return Response.json(completion);
        return new Response(events.map((event) =>
          `data: ${typeof event === 'string' ? event : JSON.stringify(event)}\n\n`).join(''));
      });
      const { signal } = new AbortController();
      assert.deepEqual(await model.complete(messages, signal), { status: 'truncated', text: '部分回复' });
      assert.deepEqual(await Array.fromAsync(model.stream(messages, signal)), [
        { type: 'delta', partType: 'markdown', text: '部分回复' },
      ]);
    });
  }
});

test('OpenAI 流提前结束时将部分回复交给调用方，并报告未完成', async (t) => {
  const { model } = configureChatModel({ AGENT_PROVIDER: 'openai', OPENAI_API_KEY: 'openai-key' });
  mockResponse(t, 'https://api.openai.com/v1/responses', 'openai-key', (body) => {
    assert.equal(body.reasoning, undefined);
    return new Response('data: {"type":"response.output_text.delta","delta":"部分回复"}\n\n');
  });
  const updates = model.stream(messages, new AbortController().signal)[Symbol.asyncIterator]();
  assert.deepEqual((await updates.next()).value, { type: 'delta', partType: 'markdown', text: '部分回复' });
  await assert.rejects(updates.next(), /Incomplete OpenAI stream/);
});
