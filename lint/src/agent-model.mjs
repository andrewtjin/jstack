import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { modelNameProblem, runsOnFable } from './model-name.mjs';

const mostProblemsListed = 20;

const faultless = { problems: [], onFable: [] };

function isText(value) {
  return typeof value === 'string' && value.trim() !== '';
}

function faulty(problem) {
  return { problems: [problem], onFable: [] };
}

function agentFindings(input) {
  if (input.subagent_type === 'fork') return faulty("a fork always runs on the caller's model and ignores model; start a fresh agent of another type and give it a model");
  if (!isText(input.model)) return faulty("the call sets no model, so the agent would run on the caller's model; add model: 'haiku', 'sonnet' or 'opus'");
  const problem = modelNameProblem(input.model);
  if (problem) return faulty(problem);
  return { problems: [], onFable: runsOnFable(input.model) ? [`model: '${input.model}'`] : [] };
}

async function workflowFindings(input, cwd) {
  // Loaded here: TypeScript costs a fifth of a second that an Agent call need not pay.
  const { scriptFindings } = await import('./workflow-script.mjs');
  if (isText(input.scriptPath)) {
    const path = resolve(cwd, input.scriptPath);
    let text;
    try {
      text = readFileSync(path, 'utf8');
    } catch (error) {
      return faulty(`${path} cannot be read (${error.code ?? error.message}), so its agents' models cannot be checked; pass the path of the script file`);
    }
    return scriptFindings(text);
  }
  if (isText(input.name)) return faulty("a workflow run by name cannot be read here, so its agents' models cannot be checked; run its script file with scriptPath");
  if (isText(input.script)) return scriptFindings(input.script);
  return faulty('the call carries no script to check; pass script or scriptPath');
}

const findingsByTool = new Map([
  ['Agent', agentFindings],
  ['Task', agentFindings],
  ['Workflow', workflowFindings],
]);

export async function dispatchVerdict(toolName, toolInput, cwd) {
  const input = typeof toolInput === 'object' && toolInput !== null ? toolInput : {};
  const { problems, onFable } = (await findingsByTool.get(toolName)?.(input, cwd)) ?? faultless;
  if (problems.length === 0) return onFable.length === 0 ? null : { ask: `agent-model: ${toolName} would start an agent on fable (${onFable.join('; ')}). A fable subagent draws down the usage cap, so it needs your go for this run.` };
  const listed = problems.slice(0, mostProblemsListed).map((problem) => `  ${problem}`);
  const unlisted = problems.length > listed.length ? [`  and ${problems.length - listed.length} more`] : [];
  return { block: [`agent-model: ${toolName} blocked. Every agent needs a fixed model, written in the call:`, ...listed, ...unlisted].join('\n') };
}
