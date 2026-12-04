import assert from 'node:assert/strict';
import test from 'node:test';
import { canUseSummary } from '../dist/chat/context/summary.js';

const completion = (text, status = 'completed') => ({ status, text });
const summary = completion('7 个账号中有 2 个在次日停用，依据为 D-02。');
const approved = completion('{"uncertain":false,"issues":[]}');

test('完整摘要并且审查明确通过时可以采用', () => {
  assert.equal(canUseSummary(summary, approved), true);
});

test('摘要或审查缺少结束状态或正文时返回 false', () => {
  for (const partial of [{ text: approved.text }, { status: 'completed' }]) {
    assert.equal(canUseSummary(partial, approved), false);
    assert.equal(canUseSummary(summary, partial), false);
  }
});

test('摘要为空、全为空白或被截断时拒绝采用', () => {
  for (const content of [null, '', ' \n ']) {
    assert.equal(canUseSummary(completion(content), approved), false);
  }
  assert.equal(canUseSummary(completion('部分摘要。', 'truncated'), approved), false);
  assert.equal(canUseSummary(completion('部分摘要。', 'failed'), approved), false);
});

test('即使 JSON 可解析，也拒绝被截断的审查结果', () => {
  assert.equal(canUseSummary(summary, completion(approved.text, 'truncated')), false);
});

test('审查报告矛盾或不确定时保留原文', () => {
  for (const verdict of [
    { uncertain: false, issues: [{ type: 'contradiction', reason: '摘要把次日写成当日' }] },
    { uncertain: true, issues: [] },
  ]) assert.equal(canUseSummary(summary, completion(JSON.stringify(verdict))), false);
});

test('拒绝无效 JSON、缺失字段和类型错误的审查结果', () => {
  for (const content of [null, '通过', 'null', '{}', '{"issues":[]}', '{"uncertain":false}',
    '{"uncertain":"false","issues":[]}', '{"uncertain":false,"issues":{}}']) {
    assert.equal(canUseSummary(summary, completion(content)), false);
  }
});
