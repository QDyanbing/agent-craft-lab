import type { ChatLimits } from '../context/chat.js';
import type { ChatModel, ModelOptions } from './chat.js';
import { DeepSeek } from './deepseek.js';
import { OpenAI } from './openai.js';

/** 上下文窗口包含输入和输出。部分模型还有独立的输入上限。 */
interface ModelPreset {
  contextWindow: number;
  maxOutputTokens: number;
  maxInputTokens?: number;
}

interface ModelProvider {
  defaultModel: string;
  minimumReplyTokens?: number;
  models: Readonly<Partial<Record<string, ModelPreset>>>;
  apiKey(env: NodeJS.ProcessEnv): string | undefined;
  create(options: ModelOptions, env: NodeJS.ProcessEnv): ChatModel;
}

/** 注册各厂商的默认模型、密钥读取规则和构造函数。null 表示接入预留项。 */
const providers: Readonly<Partial<Record<string, ModelProvider | null>>> = {
  deepseek: {
    defaultModel: 'deepseek-flash',
    models: {
      'deepseek-flash': { contextWindow: 1_048_576, maxOutputTokens: 384_000 },
      'deepseek-v4-pro': { contextWindow: 1_048_576, maxOutputTokens: 384_000 },
    },
    // 兼容项目早期只接 DeepSeek 时使用的密钥变量。
    apiKey: (env) => env.DEEPSEEK_API_KEY?.trim() || env.AGENT_API_KEY,
    create: (options) => new DeepSeek(options),
  },
  openai: {
    defaultModel: 'gpt-5.4-mini',
    minimumReplyTokens: 16,
    models: {
      'gpt-5.4-mini': { contextWindow: 400_000, maxOutputTokens: 128_000 },
      'gpt-4.1-mini': { contextWindow: 1_047_576, maxOutputTokens: 32_768 },
      'gpt-6.2-sol': { contextWindow: 1_050_000, maxInputTokens: 922_000, maxOutputTokens: 128_000 },
    },
    apiKey: (env) => env.OPENAI_API_KEY,
    create: (options, env) => new OpenAI(options, env.AGENT_OPENAI_REASONING_SUMMARY === '1'),
  },
  anthropic: null,
  gemini: null,
};

function positiveInteger(env: NodeJS.ProcessEnv, key: string) {
  const value = env[key]?.trim();
  if (!value) return undefined;
  const parsed = Number(value);
  if (!/^\d+$/.test(value) || !Number.isSafeInteger(parsed) || parsed <= 0) {
    throw new Error(`${key} must be a positive integer`);
  }
  return parsed;
}

/** 后端启动时选择适配器，同时交付对应模型的上下文预算配置。 */
export function configureChatModel(env: NodeJS.ProcessEnv): { model: ChatModel; limits: ChatLimits } {
  const providerName = env.AGENT_PROVIDER?.trim().toLowerCase() || 'deepseek';
  if (!Object.hasOwn(providers, providerName)) throw new Error(`Unknown AGENT_PROVIDER: ${providerName}`);
  const provider = providers[providerName];
  if (!provider) throw new Error(`Chat provider ${providerName} is not implemented`);

  const model = env.AGENT_MODEL?.trim() || provider.defaultModel;
  const preset = Object.hasOwn(provider.models, model) ? provider.models[model] : undefined;
  // 通过环境变量选择预设之外的模型时，需要显式提供上下文窗口。
  const modelWindowTokens = positiveInteger(env, 'AGENT_MODEL_CONTEXT_WINDOW') ?? preset?.contextWindow;
  if (!modelWindowTokens) throw new Error(`Set AGENT_MODEL_CONTEXT_WINDOW for model ${model}`);

  const replyMaxTokens = positiveInteger(env, 'AGENT_REPLY_MAX_TOKENS') ?? 4096;
  if (replyMaxTokens < (provider.minimumReplyTokens ?? 1) ||
    (preset && replyMaxTokens > preset.maxOutputTokens)) {
    throw new Error(`AGENT_REPLY_MAX_TOKENS is outside the supported limits for model ${model}`);
  }

  return {
    model: provider.create({
      apiKey: provider.apiKey(env)?.trim() ?? '',
      model,
      replyMaxTokens,
      completionMaxTokens: Math.min(2048, replyMaxTokens),
    }, env),
    limits: {
      modelWindowTokens,
      replyMaxTokens,
      modelMaxInputTokens: preset?.maxInputTokens,
      inputBudgetOverride: Number(env.AGENT_INPUT_BUDGET_TOKENS),
    },
  };
}
