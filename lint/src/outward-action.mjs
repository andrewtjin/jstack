import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { isAttribution } from './rules/no-ai-attribution.mjs';
import { hasEmDash } from './rules/no-em-dash.mjs';
import { simpleCommands } from './shell-words.mjs';

const rules = {
  sends: 'Pushes, pull requests, merges and publishing need your word.',
  spends: 'Nothing billable starts without your go for this run; check the hourly price and expected total first.',
};

const startsCompute = { does: 'starts billable RunPod compute', rule: rules.spends };

const wordsBeforeTheProgram = new Set(['rtk', 'proxy', 'timeout', 'time', 'nice', 'nohup', 'command', 'builtin', 'stdbuf', 'env', 'sudo', 'winpty', 'if', 'then', 'else', 'elif', 'do', 'while', 'until', '!']);

const gitOptionsWithValue = new Set(['-C', '-c', '--git-dir', '--work-tree', '--namespace', '--exec-path', '--config-env']);

const gitSubcommandsThatWriteText = new Set(['commit', 'tag', 'merge', 'notes']);

const ghGroupsWithText = new Set(['pr', 'issue', 'release']);

const ghVerbsThatWriteText = new Set(['create', 'edit', 'comment', 'review', 'merge', 'close']);

const publishers = new Set(['npm', 'pnpm', 'yarn', 'bun', 'cargo', 'uv']);

const runpodVerbsThatBill = new Set(['create', 'start', 'resume', 'deploy']);

const runpodToolThatBills = /^mcp__.*runpod.*__(?:create-(?:pod|endpoint|cluster|network-volume|global-volume)|deploy-hub-repo)$/;

const runpodPodAction = /^mcp__.*runpod.*__pod-action$/;

const bodyFileOption = /^(?:--body-file|--notes-file)=(.+)$/;

function programName(word) {
  return word.split(/[\\/]/).pop().toLowerCase().replace(/\.(?:exe|cmd|bat)$/, '');
}

function isBeforeTheProgram(word, index) {
  return /^[A-Za-z_]\w*=/.test(word) || wordsBeforeTheProgram.has(programName(word)) || (index > 0 && /^[-\d]/.test(word));
}

function invocation(words) {
  let index = 0;
  while (index < words.length && isBeforeTheProgram(words[index], index)) index += 1;
  const args = words.slice(index + 1);
  const [first, second] = args.filter((arg) => !arg.startsWith('-'));
  return { program: programName(words[index] ?? ''), args, first, second };
}

function gitSubcommand(args) {
  let index = 0;
  while (index < args.length && args[index].startsWith('-')) index += gitOptionsWithValue.has(args[index]) ? 2 : 1;
  return args[index];
}

function outwardAction({ program, args, first, second }) {
  if (program === 'git') return gitSubcommand(args) === 'push' ? { does: 'pushes to a remote', rule: rules.sends } : null;
  if (program === 'gh') return first === 'pr' && (second === 'create' || second === 'merge') ? { does: `runs gh pr ${second}`, rule: rules.sends } : null;
  if (program === 'runpodctl') return runpodVerbsThatBill.has(first) || runpodVerbsThatBill.has(second) ? startsCompute : null;
  return publishers.has(program) && first === 'publish' ? { does: `publishes with ${program}`, rule: rules.sends } : null;
}

function writesTextWithGh({ program, first, second }) {
  return program === 'gh' && ghGroupsWithText.has(first) && ghVerbsThatWriteText.has(second);
}

function writesText(command) {
  return writesTextWithGh(command) || (command.program === 'git' && gitSubcommandsThatWriteText.has(gitSubcommand(command.args)));
}

function bodyFileText(args, cwd) {
  const named = args.findIndex((arg) => arg === '--body-file' || arg === '--notes-file' || arg === '-F');
  const path = named === -1 ? args.map((arg) => arg.match(bodyFileOption)?.[1]).find(Boolean) : args[named + 1];
  if (path === undefined) return '';
  try {
    return readFileSync(resolve(cwd, path), 'utf8');
  } catch {
    return '';
  }
}

function textFaults(text, commands, cwd) {
  if (!commands.some(writesText)) return [];
  const sentWithGh = commands.filter(writesTextWithGh);
  const written = [text, ...sentWithGh.map((command) => bodyFileText(command.args, cwd))].join('\n');
  const faults = [];
  const credit = written.split('\n').find(isAttribution);
  if (credit !== undefined) faults.push(`it credits a code-generation tool: "${credit.trim()}". Remove the line instead of rewording it; commits, pull requests, issues and comments carry human authorship only.`);
  if (sentWithGh.length > 0 && hasEmDash(written)) faults.push('its text has an em dash. Write a period, a semicolon or a comma instead.');
  return faults;
}

function commandVerdict(toolName, text, cwd) {
  const commands = simpleCommands(text, toolName).map(invocation);
  const faults = textFaults(text, commands, cwd);
  if (faults.length > 0) return { block: [`outward-action: ${toolName} blocked. This command writes text that breaks the rules for what goes out in your name:`, ...faults.map((fault) => `  ${fault}`)].join('\n') };
  const actions = commands.map(outwardAction).filter(Boolean);
  if (actions.length === 0) return null;
  const listed = (values) => [...new Set(values)];
  return { ask: `outward-action: this command ${listed(actions.map((action) => action.does)).join(' and ')}. ${listed(actions.map((action) => action.rule)).join(' ')}` };
}

function startsRunpodCompute(toolName, input) {
  return runpodToolThatBills.test(toolName) || (runpodPodAction.test(toolName) && input.body?.action === 'start');
}

export function outwardActionVerdict(toolName, toolInput, cwd) {
  const input = typeof toolInput === 'object' && toolInput !== null ? toolInput : {};
  if (startsRunpodCompute(toolName, input)) return { ask: `outward-action: this call ${startsCompute.does}. ${startsCompute.rule}` };
  if ((toolName !== 'Bash' && toolName !== 'PowerShell') || typeof input.command !== 'string') return null;
  return commandVerdict(toolName, input.command, cwd);
}
