import { readFileSync } from 'node:fs';

export async function runClaudeHook(name, loadVerdictOf) {
  let verdict;
  try {
    const verdictOf = await loadVerdictOf();
    const call = JSON.parse(readFileSync(0, 'utf8'));
    if (typeof call?.tool_name !== 'string') throw new Error('the hook input names no tool');
    verdict = await verdictOf(call.tool_name, call.tool_input, call.cwd ?? process.cwd());
  } catch (error) {
    verdict = { block: `${name}: call blocked because the check itself failed (${error.message}). This is a tooling fault, not a fault in the call. Report it; do not bypass the hook.` };
  }
  if (verdict?.block) {
    process.stderr.write(`${verdict.block}\n`);
    process.exitCode = 2;
  } else if (verdict?.ask) {
    process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'ask', permissionDecisionReason: verdict.ask } }));
  }
}
