import { setTimeout as delay } from 'node:timers/promises';

/**
 * 用模拟模型和工单数据演示 Agent Loop 的四种情况。
 * 从仓库根目录运行 node demos/09-agent-loop/index.mjs。
 */

const tickets = {
  ADM006: { id: 'WO-006', account: 'ADM006', reason: '停用工单直到次日才派发' },
  ADM007: { id: 'WO-007', account: 'ADM007', reason: '停用任务执行失败，次日补办' },
};

async function getTicket({ account }) {
  /** 模拟 ADM007 先返回，便于观察并行结果如何与调用对应。 */
  await delay(account === 'ADM006' ? 30 : 5);
  return tickets[account];
}

const tools = {
  search_primary: {
    run() {
      throw new Error('工单库查询超时');
    },
  },
  search_archive: { run: () => [] },
  get_ticket: { run: getTicket },
  get_approval: { run: ({ ticketId }) => ({ ticketId, status: '已批准' }) },
  get_restricted_ticket: { run: getTicket, requiresApproval: true },
};

function toolCall(id, name, args) {
  return { id, type: 'function', function: { name, arguments: JSON.stringify(args) } };
}

function readToolResult(history, callId) {
  const message = history.findLast(item => item.role === 'tool' && item.tool_call_id === callId);
  return message && JSON.parse(message.content);
}

async function executeTool(call, requestApproval) {
  const { name, arguments: args } = call.function;
  const tool = tools[name];
  if (tool.requiresApproval) {
    console.log(`[暂停] 等待用户批准 ${call.id} ${name} ${args}`);
    await requestApproval(call);
    console.log(`[恢复] 继续待执行的调用 ${call.id}`);
  }

  console.log(`[执行工具] ${call.id} ${name} ${args}`);
  let result;
  try {
    result = { ok: true, data: await tool.run(JSON.parse(args)) };
  } catch (error) {
    /** 查询失败作为工具消息返回，当前轮次仍可继续。 */
    result = { ok: false, error: error.message };
  }
  const content = JSON.stringify(result);
  console.log(`[工具结果] ${call.id} ${content}`);
  return { role: 'tool', tool_call_id: call.id, content };
}

async function runTurn({ title, question, reply, requestApproval }) {
  console.log(`\n=== ${title} ===`);
  console.log(`[用户] ${question}`);
  const history = [{ role: 'user', content: question }];
  let previousStep;

  while (true) {
    const modelReply = reply(history);
    if (typeof modelReply === 'string') {
      console.log(`[最终答复] ${modelReply}`);
      return;
    }

    /** 同一批独立调用一起启动，结果仍通过各自的调用 ID 回传。 */
    console.log(`[模型请求] ${modelReply.map(call => call.id).join(', ')}`);
    history.push({ role: 'assistant', tool_calls: modelReply });
    const results = await Promise.all(modelReply.map(call => executeTool(call, requestApproval)));
    history.push(...results);
    console.log(`[结果写入上下文] ${results.map(result => result.tool_call_id).join(', ')}`);

    /** 比较相邻两步的工具名、参数和结果。每次新生成的调用 ID 不参与比较。 */
    const currentStep = JSON.stringify(modelReply.map((call, index) => ({
      ...call.function,
      result: results[index].content,
    })));
    if (currentStep === previousStep) {
      console.log('[提前结束] 连续两次调用与结果相同，未查到新信息。');
      return;
    }
    previousStep = currentStep;
  }
}

await runTurn({
  title: '1. 查询失败后换来源',
  question: '查一下 ADM007 延迟停用的原因。',
  reply(history) {
    const account = { account: 'ADM007' };
    const primary = readToolResult(history, 'primary');
    if (!primary) return [toolCall('primary', 'search_primary', account)];
    const archive = readToolResult(history, 'archive');
    if (!primary.ok && !archive) return [toolCall('archive', 'search_archive', account)];
    return '主工单库查询超时，归档查询成功但没有匹配记录，延迟原因待核实。';
  },
});

await runTurn({
  title: '2. 并行查询，拿到工单号后再查审批',
  question: '查 ADM006 和 ADM007 的工单，再查 ADM007 工单的审批状态。',
  reply(history) {
    const firstTicket = readToolResult(history, 'ticket-6');
    const secondTicket = readToolResult(history, 'ticket-7');
    if (!firstTicket || !secondTicket) {
      return [
        toolCall('ticket-6', 'get_ticket', { account: 'ADM006' }),
        toolCall('ticket-7', 'get_ticket', { account: 'ADM007' }),
      ];
    }
    const approval = readToolResult(history, 'approval');
    if (!approval) return [toolCall('approval', 'get_approval', { ticketId: secondTicket.data.id })];
    return `ADM006 工单为 ${firstTicket.data.id}，ADM007 工单 ${approval.data.ticketId} 的审批状态为「${approval.data.status}」。`;
  },
});

await runTurn({
  title: '3. 等待批准后恢复同一轮',
  question: '查 ADM007 的受限工单。',
  async requestApproval(call) {
    await delay(20);
    console.log(`[模拟用户] 批准 ${call.id}`);
  },
  reply(history) {
    const restricted = readToolResult(history, 'restricted');
    if (!restricted) return [toolCall('restricted', 'get_restricted_ticket', { account: 'ADM007' })];
    return `ADM007 延迟原因是${restricted.data.reason}。`;
  },
});

await runTurn({
  title: '4. 重复查询无进展',
  question: '在归档中查 ADM007 的停用工单。',
  reply(history) {
    return [toolCall(`archive-${history.length}`, 'search_archive', {
      account: 'ADM007',
      period: '本次核查期间',
    })];
  },
});
