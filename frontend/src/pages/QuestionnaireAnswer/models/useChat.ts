import i18n from '@/i18n';
import { getChat } from '@/services/chat';
import { SSERequestError } from '@/utils/sseRequest';
import { create } from 'zustand';
import usePage from './usePage';

interface ChatState {
  loading: boolean;
  history: API.IChatMessage[];
  pending?: API.IChatMessage;
  reply: string;
  draft: string;
  error: string;
}

interface Store extends ChatState {
  setDraft: (draft: string) => void;
  onChat: (value: string) => Promise<void>;
  onCancel: () => void;
}

export default create<Store>((set, get) => {
  const initialState: ChatState = {
    loading: false,
    history: [],
    pending: undefined,
    reply: '',
    draft: '',
    error: '',
  };
  let request: AbortController | undefined;

  const setDraft = (draft: string) => set({ draft });

  const onChat = async (value: string) => {
    const content = value.trim();
    if (!usePage.getState().uuid || !content || request) return;
    if (content.length > 16000) {
      set({ error: i18n.t('chat.tooLong', { ns: 'questionnaireAnswer' }) });
      return;
    }

    const controller = new AbortController();
    const message = { role: 'user', content } as const;
    const { history } = get();
    request = controller;
    set({ loading: true, pending: message, draft: '', error: '' });

    let answer = '';
    let reader: ReadableStreamDefaultReader<string> | undefined;
    try {
      reader = await getChat({ messages: [...history.slice(-12), message] }, controller.signal);
      while (true) {
        const { done, value: eventText } = await reader.read();
        if (controller.signal.aborted) break;
        if (done) throw new Error('Chat response ended before completion');
        const event = JSON.parse(eventText) as { delta?: unknown; done?: boolean };
        if (event?.done === true) break;
        if (typeof event?.delta !== 'string') throw new Error('Invalid chat event');
        answer += event.delta;
        set({ reply: answer });
      }
    } catch (cause) {
      if (!controller.signal.aborted) {
        answer = '';
        const error =
          cause instanceof SSERequestError
            ? cause.message
            : i18n.t('chat.failed', { ns: 'questionnaireAnswer' });
        set({ error });
      }
    } finally {
      if (reader) {
        await reader.cancel().catch(() => undefined);
        reader.releaseLock();
      }
      if (request === controller) {
        request = undefined;
        const completed = { loading: false, pending: undefined, reply: '' };
        if (answer.trim()) {
          set({
            ...completed,
            history: [...history, message, { role: 'assistant', content: answer }],
          });
        } else {
          set({ ...completed, draft: value });
        }
      }
    }
  };

  const onCancel = () => request?.abort();

  usePage.subscribe(({ uuid }, previous) => {
    if (uuid === previous.uuid) return;
    request?.abort();
    request = undefined;
    set(initialState);
  });

  return { ...initialState, setDraft, onChat, onCancel };
});
