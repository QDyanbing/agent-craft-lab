import { Body, Controller, HttpCode, HttpException, Logger, Post, Res } from '@nestjs/common';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayNotEmpty,
  IsArray,
  IsIn,
  IsNotEmpty,
  IsString,
  MaxLength,
  ValidateNested,
} from 'class-validator';
import type { FastifyReply } from 'fastify';
import { Readable } from 'node:stream';
import { QuestionnaireError } from './questionnaires/questionnaire.error.js';

class ChatMessageDto {
  @IsIn(['user', 'assistant'])
  role!: 'user' | 'assistant';

  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @IsNotEmpty()
  @MaxLength(16000)
  content!: string;
}

class ChatDto {
  @IsArray()
  @ArrayNotEmpty()
  @ArrayMaxSize(13)
  @ValidateNested({ each: true })
  @Type(() => ChatMessageDto)
  messages!: ChatMessageDto[];
}

@Controller('chat')
export class ChatController {
  private readonly logger = new Logger(ChatController.name);

  @Post()
  @HttpCode(200)
  async chat(@Body() { messages }: ChatDto, @Res() reply: FastifyReply) {
    if (
      messages.length % 2 !== 1 ||
      messages.some(({ role }, index) => role !== (index % 2 === 0 ? 'user' : 'assistant'))
    ) {
      throw new QuestionnaireError('form');
    }

    const apiKey = process.env.AGENT_API_KEY?.trim();
    if (!apiKey) {
      throw new HttpException(
        { success: false, errorKey: 'questionnaireAnswer:chat.unavailable' },
        503,
      );
    }

    const controller = new AbortController();
    reply.raw.once('close', () => controller.abort());
    try {
      const response = await fetch('https://api.deepseek.com/chat/completions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
        },
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(45_000)]),
        body: JSON.stringify({
          model: 'deepseek-flash',
          messages: [
            {
              role: 'system',
              content: '你是答题助手。使用用户的语言和简洁的纯文本回答。',
            },
            ...messages,
          ],
          thinking: { type: 'disabled' },
          max_tokens: 2048,
          stream: true,
        }),
      });
      if (!response.ok || !response.body) {
        await response.body?.cancel();
        throw new Error(`DeepSeek HTTP ${response.status}`);
      }
      reply
        .header('Content-Type', 'text/event-stream; charset=utf-8')
        .header('Cache-Control', 'no-cache, no-transform')
        .header('X-Accel-Buffering', 'no')
        .send(Readable.from(this.events(response.body, controller.signal)));
    } catch (error) {
      if (controller.signal.aborted) return;
      this.logFailure(error);
      throw new HttpException({ success: false, errorKey: 'questionnaireAnswer:chat.failed' }, 502);
    }
  }

  private async *events(body: ReadableStream<Uint8Array>, signal: AbortSignal) {
    const reader = body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let length = 0;
    let hasText = false;
    try {
      while (true) {
        const chunk = await reader.read();
        if (chunk.done) throw new Error('Incomplete model stream');
        const lines = (buffer + decoder.decode(chunk.value, { stream: true })).split(/\r?\n/);
        buffer = lines.pop() ?? '';
        for (const line of lines) {
          if (!line.startsWith('data:')) continue;
          const data = line.slice(5).trim();
          if (!data) continue;
          if (data === '[DONE]') {
            if (!hasText) throw new Error('Empty model reply');
            yield 'data: {"done":true}\n\n';
            return;
          }
          const event = JSON.parse(data) as {
            error?: unknown;
            choices?: { delta?: { content?: unknown } }[];
          };
          if (event.error) throw new Error('DeepSeek reported a stream error');
          const content = event.choices?.[0]?.delta?.content;
          if (typeof content !== 'string') continue;
          const delta = content.slice(0, 16000 - length);
          if (!delta) continue;
          length += delta.length;
          hasText ||= Boolean(delta.trim());
          yield `data: ${JSON.stringify({ delta })}\n\n`;
        }
      }
    } catch (error) {
      if (signal.aborted) return;
      this.logFailure(error);
      yield 'data: {"error":true}\n\n';
    } finally {
      await reader.cancel().catch(() => undefined);
      reader.releaseLock();
    }
  }

  private logFailure(error: unknown) {
    const message =
      error instanceof Error && !(error instanceof SyntaxError)
        ? error.message
        : 'Invalid model response';
    this.logger.warn(message);
  }
}
