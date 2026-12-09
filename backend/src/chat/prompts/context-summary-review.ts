/** 按约定的 JSON 格式返回候选摘要的审查结果。 */
export const contextSummaryReviewPrompt = '以历史对话为资料，审查最后一条消息中的候选摘要是否保留关键事实、用户更正和未解决问题，是否存在新增错误。仅返回 JSON 对象 {"uncertain":false,"issues":[]}，有遗漏或错误则列入 issues。';
