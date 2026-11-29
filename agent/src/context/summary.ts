interface TextCompletion {
  finishReason?: string;
  message: { content?: string };
}

/** 按压缩 demo 的审查约定，判断摘要是否完整且已通过内容审查。 */
export function canUseSummary(summary: TextCompletion, review: TextCompletion): boolean {
  /** 即使截断处恰好形成完整句子或合法 JSON，也要检查两次生成的结束原因。 */
  if (summary.finishReason !== 'stop' || review.finishReason !== 'stop') return false;
  if (!summary.message.content?.trim() || !review.message.content) return false;

  try {
    const verdict = JSON.parse(review.message.content);
    /** 审查必须明确返回 uncertain 为 false，并列出空的问题清单。 */
    return verdict?.uncertain === false && Array.isArray(verdict.issues) && verdict.issues.length === 0;
  } catch {
    return false;
  }
}
