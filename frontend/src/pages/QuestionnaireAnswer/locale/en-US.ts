export default {
  language: 'en-US',
  namespace: 'questionnaireAnswer',
  resources: {
    question: '{{number}} {{title}}',
    empty: 'This questionnaire has no questions yet',
    chat: {
      failed: 'AI could not reply. Please try again.',
      unavailable: 'AI chat requires AGENT_API_KEY on the backend.',
      tooLong: 'Messages can contain up to 16,000 characters.',
    },
  },
} satisfies I18n.Locale;
