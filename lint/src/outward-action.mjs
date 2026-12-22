import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { ghSubcommand, gitSubcommand, valueOf } from './outward/words.mjs';
import { programsThatPrintTheirWords, simpleCommands } from './shell-words.mjs';

const partsOfARule = ['asks', 'asksOfTool', 'faultInText'];

const wordsBeforeTheProgram = new Set(['rtk', 'proxy', 'timeout', 'time', 'nice', 'nohup', 'command', 'builtin', 'stdbuf', 'env', 'sudo', 'winpty', 'if', 'then', 'else', 'elif', 'do', 'while', 'until', '!', '{']);

const optionsThatOnlyShow = new Set(['--dry-run', '--help', '-h']);

const gitSubcommandsThatWriteText = new Set(['commit', 'tag', 'merge', 'notes']);

const ghGroupsWithText = new Set(['pr', 'issue', 'release']);

const ghVerbsThatWriteText = new Set(['create', 'edit', 'comment', 'review', 'merge', 'close']);

// A value that keeps doubling would outgrow memory, and no text git or gh sends is this long.
const longestValueKept = 100_000;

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

function writesTextWithGh({ program, args }) {
  const [group, verb] = ghSubcommand(args);
  return program === 'gh' && ghGroupsWithText.has(group) && ghVerbsThatWriteText.has(verb);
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

function answers(rules, part, ...call) {
  return rules.map((rule) => rule[part]?.(...call)).filter(Boolean);
}

function faultsOf(rules, command, commands, cwd) {
  if (!writesText(command)) return [];
  const withGh = writesTextWithGh(command);
  const sent = [command.args.join('\n'), withGh ? bodyFileText(command, commands, cwd) : ''].join('\n');
  return answers(rules, 'faultInText', sent, { withGh });
}

function listed(values) {
  return [...new Set(values)];
}

function question(call, actions) {
  return { ask: `outward-action: this ${call} ${listed(actions.map((action) => action.does)).join(' and ')}. ${listed(actions.map((action) => action.rule)).join(' ')}` };
}

function onlyShows({ args }) {
  return args.some((arg) => optionsThatOnlyShow.has(arg));
}

const nothingFound = { faults: [], actions: [] };

function foundInCommand(rules, toolName, text, cwd) {
  const commandWords = simpleCommands(text, toolName);
  const variables = variablesSetIn(commandWords);
  const commands = commandWords.map((words) => invocation(words, variables));
  return {
    faults: listed(commands.flatMap((command) => faultsOf(rules, command, commands, cwd))),
    actions: commands.filter((command) => !onlyShows(command)).flatMap((command) => answers(rules, 'asks', command)),
  };
}

// A part spelled wrong would make a rule that never answers, so it is refused here.
function ruleProblem([name, rule]) {
  const parts = rule !== null && typeof rule === 'object' ? Object.keys(rule) : [];
  const wellFormed = parts.length > 0 && parts.every((part) => partsOfARule.includes(part) && typeof rule[part] === 'function');
  return wellFormed ? [] : [`the outward-action rule ${name} must be an object holding one or more of ${partsOfARule.join(', ')}, each a function, and nothing else`];
}

// Anything else, a list or a Map for one, would read as no rules at all.
function isAPlainObject(value) {
  return value !== null && typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype;
}

export function outwardActionCheck(namedRules) {
  if (!isAPlainObject(namedRules)) throw new Error('the setup must give outwardAction as an object of named rules, such as { ...core.outwardAction, myRule }');
  const problems = Object.entries(namedRules).flatMap(ruleProblem);
  if (problems.length > 0) throw new Error(problems.join('; '));
  const rules = Object.values(namedRules);
  return (toolName, toolInput, cwd) => {
    const input = typeof toolInput === 'object' && toolInput !== null ? toolInput : {};
    const isCommand = (toolName === 'Bash' || toolName === 'PowerShell') && typeof input.command === 'string';
    const { faults, actions } = isCommand ? foundInCommand(rules, toolName, input.command, cwd) : nothingFound;
    if (faults.length > 0) return { block: [`outward-action: ${toolName} blocked. The text this command sends with git or gh breaks the rules for what goes out in your name:`, ...faults.map((fault) => `  ${fault}`)].join('\n') };
    const asked = [...answers(rules, 'asksOfTool', toolName, input), ...actions];
    return asked.length === 0 ? null : question(isCommand ? 'command' : 'call', asked);
  };
}
