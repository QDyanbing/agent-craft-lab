import assert from 'node:assert/strict';
import test from 'node:test';
import { createContext } from '../dist/chat/context/create-context.js';
import { ChatAgent } from '../dist/chat/runtime/chat.js';

const limits = { modelWindowTokens: 10000, replyMaxTokens: 1024, inputBudgetOverride: 1000 };
const message = (messageNo, role, content) => ({ messageNo, role, content: [{ type: 'text', content }] });

test('聊天、生成摘要和审查按相同顺序添加摘要和历史，审查另附候选摘要', () => {
  const history = [message(2, 'USER', '新问题'), message(3, 'ASSISTANT', '回复')];
  const summary = { uuid: 's', throughMessageNo: 1, content: '上次摘要' };
  const expected = [
    { role: 'assistant', content: '历史对话摘要\n上次摘要' },
    { role: 'user', content: '新问题' },
    { role: 'assistant', content: '回复' },
  ];
  const chat = createContext({ type: 'chat', history, summary });
  const draft = createContext({ type: 'summary', history, summary });
  const review = createContext({ type: 'review', history, summary, candidate: '候选文本' });
  assert.deepEqual(chat.slice(1), expected);
  assert.deepEqual(draft.slice(1), expected);
  assert.deepEqual(review.slice(1), [...expected, { role: 'user', content: '待审查的候选摘要\n候选文本' }]);
  assert.notEqual(draft[0].content, review[0].content);
});

test('Agent 拒绝未通过审查的摘要并使用原始上下文继续回复', async () => {
  const draftContent = '之前讨论了聊天历史。';
  const original = '历史资料 '.repeat(240);
  const history = [message(1, 'USER', '第一轮'), message(2, 'ASSISTANT', original), message(3, 'USER', '第二轮')];
  const decisions = [];
  const updates = [];
  const model = {
    async complete(_messages, _signal, format) {
      return {
        status: 'completed',
        text: format === 'json' ? '{"uncertain":true,"issues":[]}' : draftContent,
      };
    },
    async *stream(messages) {
      assert.equal(messages[2].content, original);
      assert.doesNotMatch(messages[0].content, /之前讨论了聊天历史/);
      yield { type: 'delta', partType: 'markdown', text: '回复正文' };
    },
  };
  const agent = new ChatAgent(model, limits);
  await agent.generate({
    conversationId: 'chat',
    context: { history, lastTotalTokens: null },
    signal: new AbortController().signal,
    summaries: {
      create: (draft) => {
        assert.deepEqual(draft, { throughMessageNo: 2, content: draftContent });
        return { uuid: 'draft', ...draft };
      },
      review: (uuid, accepted) => {
        decisions.push({ uuid, accepted });
        return accepted;
      },
    },
    emit: (update) => updates.push(update),
  });
  assert.deepEqual(decisions, [{ uuid: 'draft', accepted: false }]);
  assert.equal(updates.find(({ type }) => type === 'compactionFinished').succeeded, false);
  assert.deepEqual(updates.at(-1).parts, [{ type: 'markdown', content: '回复正文' }]);
});

test('Agent 只在同一会话复用已保存回复的实测用量', async () => {
  const model = {
    async *stream() {
      yield { type: 'delta', partType: 'markdown', text: '回复' };
      yield { type: 'usage', totalTokens: 310, contextTokens: 310 };
    },
  };
  const agent = new ChatAgent(model, limits);
  const first = message(1, 'USER', '你好');
  const reusableUsage = await agent.generate({
    conversationId: 'chat',
    context: { history: [first], lastTotalTokens: null },
    signal: new AbortController().signal,
    summaries: { create: () => assert.fail('Unexpected compaction'), review: () => false },
    emit: () => {},
  });
  assert.deepEqual(reusableUsage, { summaryUuid: undefined, tokens: 310 });
  agent.recordUsage('chat', 2, reusableUsage);

  const context = { history: [first, message(2, 'ASSISTANT', '回复'), message(3, 'USER', 'a')], lastTotalTokens: 310 };
  assert.equal(agent.getUsage('chat', context).usedTokens, 315);
  const freshUsage = agent.getUsage('other', context).usedTokens;
  assert.ok(freshUsage < 310);
  agent.forgetUsage('chat');
  assert.equal(agent.getUsage('chat', context).usedTokens, freshUsage);
});
