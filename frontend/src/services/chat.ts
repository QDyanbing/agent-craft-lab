import { SSERequest } from '@/utils/sseRequest';

export const getChat = (data: API.IChatParams, signal: AbortSignal) =>
  SSERequest(`/api/chat`, data, signal);
