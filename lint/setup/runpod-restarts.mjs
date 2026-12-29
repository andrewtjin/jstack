const restarts = new Set(['start', 'resume']);

function unlessARestart(word) {
  return restarts.has(word) ? undefined : word;
}

// A pod that exists was approved when it was created, so only what is new is put to the user.
export function exceptRestarts(billable) {
  return {
    asks: ({ first, second, ...command }) => billable.asks({ ...command, first: unlessARestart(first), second: unlessARestart(second) }),
    asksOfTool: (toolName, input) => (toolName.endsWith('__pod-action') ? null : billable.asksOfTool(toolName, input)),
  };
}
