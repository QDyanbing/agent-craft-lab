export default {
  language: 'zh-CN',
  namespace: 'questionnaireAnswer',
  resources: {
    question: '{{number}} {{title}}',
    empty: '这份问卷尚无题目',
    chat: {
      title: 'AI 答题',
      trigger: 'AI 答题',
      close: '关闭 AI 答题',
      history: '对话记录',
      assistant: 'AI 助手',
      you: '你',
      welcome: '把题干或选项发给我，我们可以一起梳理答题思路。',
      placeholder: '输入你想问的问题',
      send: '发送消息',
      stop: '停止生成',
      failed: 'AI 暂时无法回复，请重试。',
      unavailable: 'AI 答题尚未配置，请在后端设置 AGENT_API_KEY。',
      tooLong: '消息不能超过 16,000 字符。',
    },
  },
} satisfies I18n.Locale;
