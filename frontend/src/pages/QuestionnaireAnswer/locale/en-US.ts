export default {
  language: 'en-US',
  namespace: 'questionnaireAnswer',
  resources: {
    question: '{{number}} {{title}}',
    empty: 'This questionnaire has no questions yet',
    chat: {
      title: 'AI answer assistant',
      trigger: 'AI Chat',
      close: 'Close AI answer assistant',
      history: 'Conversation history',
      assistant: 'AI assistant',
      you: 'You',
      welcome: 'Share the question or its options and we can work through it together.',
      placeholder: 'Type your question',
      send: 'Send message',
      stop: 'Stop generating',
      failed: 'AI could not reply. Please try again.',
      unavailable: 'AI chat requires AGENT_API_KEY on the backend.',
      tooLong: 'Messages can contain up to 16,000 characters.',
    },
  },
} satisfies I18n.Locale;
