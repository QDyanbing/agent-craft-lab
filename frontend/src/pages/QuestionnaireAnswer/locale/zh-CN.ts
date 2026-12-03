export default {
  language: 'zh-CN',
  namespace: 'questionnaireAnswer',
  resources: {
    question: '{{number}} {{title}}',
    empty: '这份问卷尚无题目',
    chat: {
      failed: 'AI 暂时无法回复，请重试。',
      unavailable: 'AI 答题尚未配置，请在后端设置 AGENT_API_KEY。',
      tooLong: '消息不能超过 16,000 字符。',
    },
  },
} satisfies I18n.Locale;
