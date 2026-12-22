const startsCompute = { does: 'starts billable RunPod compute', rule: 'Nothing billable starts without your go for this run; check the hourly price and expected total first.' };

const verbsThatBill = new Set(['create', 'start', 'resume', 'deploy']);

const toolThatBills = /^mcp__.*runpod.*__(?:create-(?:pod|endpoint|cluster|network-volume|global-volume)|deploy-hub-repo)$/;

const podAction = /^mcp__.*runpod.*__pod-action$/;

export const billableRunpod = {
  asks: ({ program, first, second }) => (program === 'runpodctl' && (verbsThatBill.has(first) || verbsThatBill.has(second)) ? startsCompute : null),
  asksOfTool: (toolName, input) => (toolThatBills.test(toolName) || (podAction.test(toolName) && input.body?.action === 'start') ? startsCompute : null),
};
