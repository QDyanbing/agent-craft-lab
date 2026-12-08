import type { ModelCompletion } from '../models/chat.js';

/** 压缩生成的摘要正文及其覆盖的最后一条消息。 */
export interface SummaryDraft {
  throughMessageNo: number;
  content: string;
}

/** 已保存的对话摘要。 */
export interface ChatSummary extends SummaryDraft {
  uuid: string;
}

/** 按压缩 demo 的审查约定，判断摘要是否完整且已通过内容审查。 */
export function canUseSummary(summary: ModelCompletion, review: ModelCompletion): boolean {
  /** 即使截断处恰好形成完整句子或合法 JSON，也要检查两次生成的结束原因。 */
  if (summary.status !== 'completed' || review.status !== 'completed') return false;
  if (!summary.text?.trim() || !review.text) return false;

  try {
    const verdict = JSON.parse(review.text);
    /** 审查必须明确返回 uncertain 为 false，并列出空的问题清单。 */
    return verdict?.uncertain === false && Array.isArray(verdict.issues) && verdict.issues.length === 0;
  } catch {
    return false;
  }
}
