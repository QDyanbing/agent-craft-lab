import { Buffer } from 'node:buffer';

const contextWindow = 1_048_576;
const reservedOutputTokens = 1_024;
const safetyTokens = 256;
const compactThreshold = Math.ceil((contextWindow - reservedOutputTokens - safetyTokens) * 0.8);

export function shouldCompact(previousTokens, appendedMessages) {
  if (!Number.isSafeInteger(previousTokens) || previousTokens < 0) {
    throw new RangeError('previousTokens must be a non-negative safe integer');
  }

  // 每条新增消息按 UTF-8 正文每 4 字节估算 1 个 token，分别向上取整。
  const addedTokens = appendedMessages.reduce((total, { content }) => {
    return total + Math.ceil(Buffer.byteLength(content, 'utf8') / 4);
  }, 0);
  return previousTokens + addedTokens >= compactThreshold;
}

export function canUseSummary(summary, review) {
  if (summary.finishReason !== 'stop' || review.finishReason !== 'stop') return false;
  if (!summary.message.content?.trim() || !review.message.content) return false;

  try {
    const verdict = JSON.parse(review.message.content);
    return verdict?.uncertain === false && Array.isArray(verdict.issues) && verdict.issues.length === 0;
  } catch {
    return false;
  }
}
