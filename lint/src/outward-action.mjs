import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { isAttribution } from './rules/no-ai-attribution.mjs';
import { hasEmDash } from './rules/no-em-dash.mjs';
import { programsThatPrintTheirWords, simpleCommands } from './shell-words.mjs';

const rules = {
  sends: 'What cannot be undone on GitHub, and publishing, need your word.',
  spends: 'Nothing billable starts without your go for this run; check the hourly price and expected total first.',
};

const startsCompute = { does: 'starts billable RunPod compute', rule: rules.spends };

const wordsBeforeTheProgram = new Set(['rtk', 'proxy', 'timeout', 'time', 'nice', 'nohup', 'command', 'builtin', 'stdbuf', 'env', 'sudo', 'winpty', 'if', 'then', 'else', 'elif', 'do', 'while', 'until', '!', '{']);

const optionsThatOnlyShow = new Set(['--dry-run', '--help', '-h']);

const gitOptionsWithValue = new Set(['-C', '-c', '--git-dir', '--work-tree', '--namespace', '--exec-path', '--config-env']);

const gitSubcommandsThatWriteText = new Set(['commit', 'tag', 'merge', 'notes']);

const ghGroupsWithText = new Set(['pr', 'issue', 'release']);

const ghVerbsThatWriteText = new Set(['create', 'edit', 'comment', 'review', 'merge', 'close']);

const ghActions = new Set(['pr create', 'pr merge', 'workflow run']);

const ghApiOptionsThatSend = new Set(['-f', '-F', '--field', '--raw-field', '--input']);

const publishers = new Set(['npm', 'pnpm', 'yarn', 'bun', 'cargo', 'uv', 'poetry']);

// A value that keeps doubling would outgrow memory, and no text git or gh sends is this long.
const longestValueKept = 100_000;

const runpodVerbsThatBill = new Set(['create', 'start', 'resume', 'deploy']);

const runpodToolThatBills = /^mcp__.*runpod.*__(?:create-(?:pod|endpoint|cluster|network-volume|global-volume)|deploy-hub-repo)$/;

const runpodPodAction = /^mcp__.*runpod.*__pod-action$/;

function programName(word) {
  return word.split(/[\\/]/).pop().toLowerCase().replace(/\.(?:exe|cmd|bat)$/, '');
}

function isBeforeTheProgram(word, index) {
  return /^[A-Za-z_]\w*=/.test(word) || wordsBeforeTheProgram.has(programName(word)) || (index > 0 && /^[-\d]/.test(word));
}

function setsAPowershellVariable(words) {
  return /^\$[\w:]+$/.test(words[0] ?? '') && words[1] === '=';
}

// Names are kept in lower case because PowerShell ignores case in them.
function filledIn(word, variables) {
  return word.replace(/\$\{?([A-Za-z_]\w*)\}?/g, (reference, name) => variables.get(name.toLowerCase()) ?? reference);
}

function variablesSetIn(commandWords) {
  const values = new Map();
  // An empty value is one the shell works out when it runs, so the name stays as written.
  const set = (name, value) => {
    const filled = filledIn(value, values);
    if (filled !== '' && filled.length <= longestValueKept) values.set(name.toLowerCase(), filled);
  };
  for (const words of commandWords) {
    for (const word of words) {
      const [, name, value] = word.match(/^([A-Za-z_]\w*)=([^]*)$/) ?? [];
      if (name !== undefined) set(name, value);
    }
    if (setsAPowershellVariable(words) && words.length === 3) set(words[0].slice(1), words[2]);
  }
  return values;
}

function invocation(words, variables) {
  let index = setsAPowershellVariable(words) ? 2 : 0;
  while (index < words.length && isBeforeTheProgram(words[index], index)) index += 1;
  const args = words.slice(index + 1).map((word) => filledIn(word, variables));
  const [first, second] = args.filter((arg) => !arg.startsWith('-'));
  return { program: programName(words[index] ?? ''), args, first, second };
}

function valueOf(args, names) {
  const named = args.findIndex((arg) => names.includes(arg));
  if (named !== -1) return args[named + 1];
  return args.flatMap((arg) => names.filter((name) => name.startsWith('--') && arg.startsWith(`${name}=`)).map((name) => arg.slice(name.length + 1)))[0];
}

function gitSubcommand(args) {
  let index = 0;
  while (index < args.length && args[index].startsWith('-')) index += gitOptionsWithValue.has(args[index]) ? 2 : 1;
  return args[index];
}

function ghApiAction(args) {
  const method = (valueOf(args, ['-X', '--method']) ?? args.find((arg) => /^-X\w/.test(arg))?.slice(2))?.toUpperCase();
  if (method === 'DELETE') return 'deletes through gh api';
  if (!args.some((arg) => /\/pulls(?:\/|$)/.test(arg))) return null;
  const writes = method === undefined ? args.some((arg) => ghApiOptionsThatSend.has(arg)) : method !== 'GET';
  return writes ? 'writes a pull request through gh api' : null;
}

function ghAction({ args, first, second }) {
  if (first === 'api') return ghApiAction(args);
  if (ghActions.has(`${first} ${second}`) || second === 'delete') return `runs gh ${first} ${second}`;
  if (first === 'repo' && second === 'create' && args.includes('--public')) return 'creates a public repository';
  return first === 'repo' && second === 'edit' && args.some((arg) => arg.startsWith('--visibility')) ? 'changes who can see a repository' : null;
}

// A push can be undone unless it overwrites or deletes what the remote holds.
function overwritesOrDeletes(args) {
  return args.some((arg) => /^--(?:force|mirror|delete|prune)/.test(arg) || /^-\w*[fd]/.test(arg) || /^[+:]./.test(arg));
}

function sending(does) {
  return does === null ? null : { does, rule: rules.sends };
}

function outwardAction(command) {
  const { program, args, first, second } = command;
  if (args.some((arg) => optionsThatOnlyShow.has(arg))) return null;
  if (program === 'git') return sending(gitSubcommand(args) === 'push' && overwritesOrDeletes(args) ? 'overwrites or deletes history on a remote' : null);
  if (program === 'gh') return sending(ghAction(command));
  if (program === 'runpodctl') return runpodVerbsThatBill.has(first) || runpodVerbsThatBill.has(second) ? startsCompute : null;
  return sending(publishers.has(program) && args.includes('publish') ? `publishes with ${program}` : null);
}

function writesTextWithGh({ program, first, second }) {
  return program === 'gh' && ghGroupsWithText.has(first) && ghVerbsThatWriteText.has(second);
}

function writesText(command) {
  return writesTextWithGh(command) || (command.program === 'git' && gitSubcommandsThatWriteText.has(gitSubcommand(command.args)));
}

function rewrites(path) {
  return ({ args }) => args.some((arg, index) => arg === `>${path}` || (arg === path && args[index - 1] === '>'));
}

// Git Bash writes C:\x as /c/x, which node cannot open.
function asNodeOpensIt(path) {
  return process.platform === 'win32' ? path.replace(/^\/([A-Za-z])\//, '$1:/') : path;
}

// A file this line rewrites is judged by what the line writes into it, when that can be read.
function bodyFileText(command, commands, cwd) {
  const path = valueOf(command.args, ['--body-file', '--notes-file', '-F']);
  if (path === undefined) return '';
  const writers = commands.filter(rewrites(path));
  if (writers.length > 0) return writers.filter(({ program }) => programsThatPrintTheirWords.has(program)).flatMap(({ args }) => args).join('\n');
  try {
    return readFileSync(resolve(cwd, asNodeOpensIt(path)), 'utf8');
  } catch {
    return '';
  }
}

function faultsOf(command, commands, cwd) {
  if (!writesText(command)) return [];
  const withGh = writesTextWithGh(command);
  const sent = [command.args.join('\n'), withGh ? bodyFileText(command, commands, cwd) : ''].join('\n');
  const faults = [];
  const credit = sent.split('\n').find(isAttribution);
  if (credit !== undefined) faults.push(`it credits a code-generation tool: "${credit.trim()}". Remove the line instead of rewording it; commits, pull requests, issues and comments carry human authorship only.`);
  if (withGh && hasEmDash(sent)) faults.push('its text has an em dash. Write a period, a semicolon or a comma instead.');
  return faults;
}

function listed(values) {
  return [...new Set(values)];
}

function commandVerdict(toolName, text, cwd) {
  const commandWords = simpleCommands(text, toolName);
  const variables = variablesSetIn(commandWords);
  const commands = commandWords.map((words) => invocation(words, variables));
  const faults = listed(commands.flatMap((command) => faultsOf(command, commands, cwd)));
  if (faults.length > 0) return { block: [`outward-action: ${toolName} blocked. The text this command sends with git or gh breaks the rules for what goes out in your name:`, ...faults.map((fault) => `  ${fault}`)].join('\n') };
  const actions = commands.map(outwardAction).filter(Boolean);
  if (actions.length === 0) return null;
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
