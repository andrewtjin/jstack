import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { isModelName, notAModelName } from './model-name.mjs';

const mostProblemsListed = 20;

function isText(value) {
  return typeof value === 'string' && value.trim() !== '';
}

function agentProblems(input) {
  if (input.subagent_type === 'fork') return ["a fork always runs on the caller's model and ignores model; start a fresh agent of another type and give it a model"];
  if (!isText(input.model)) return ["the call sets no model, so the agent would run on the caller's model; add model: 'haiku', 'sonnet' or 'opus'"];
  return isModelName(input.model) ? [] : [notAModelName(input.model)];
}

async function workflowProblems(input, cwd) {
  // Loaded here: TypeScript costs a fifth of a second that an Agent call need not pay.
  const { scriptProblems } = await import('./workflow-script.mjs');
  if (isText(input.scriptPath)) {
    const path = resolve(cwd, input.scriptPath);
    let text;
    try {
      text = readFileSync(path, 'utf8');
    } catch (error) {
      return [`${path} cannot be read (${error.code ?? error.message}), so its agents' models cannot be checked; pass the path of the script file`];
    }
    return scriptProblems(text);
  }
  if (isText(input.name)) return ["a workflow run by name cannot be read here, so its agents' models cannot be checked; run its script file with scriptPath"];
  if (isText(input.script)) return scriptProblems(input.script);
  return ['the call carries no script to check; pass script or scriptPath'];
}

const checksByTool = new Map([
  ['Agent', agentProblems],
  ['Task', agentProblems],
  ['Workflow', workflowProblems],
]);

export async function dispatchVerdict(toolName, toolInput, cwd) {
  const input = typeof toolInput === 'object' && toolInput !== null ? toolInput : {};
  const problems = (await checksByTool.get(toolName)?.(input, cwd)) ?? [];
  if (problems.length === 0) return null;
  const listed = problems.slice(0, mostProblemsListed).map((problem) => `  ${problem}`);
  const unlisted = problems.length > listed.length ? [`  and ${problems.length - listed.length} more`] : [];
  return { block: [`agent-model: ${toolName} blocked. Every agent needs a fixed model, written in the call:`, ...listed, ...unlisted].join('\n') };
}
