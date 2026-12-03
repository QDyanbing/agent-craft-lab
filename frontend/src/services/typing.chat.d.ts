declare namespace API {
  interface IChatParams {
    messages: IChatMessage[];
  }

  interface IChatMessage {
    role: 'user' | 'assistant';
    content: string;
  }
}
