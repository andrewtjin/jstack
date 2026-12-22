import { ghSubcommand, gitSubcommand, valueOf } from './words.mjs';

const rule = 'What cannot be undone on GitHub needs your word.';

const ghActions = new Set(['pr create', 'pr merge', 'workflow run']);

const pushOptionsThatDestroy = ['force', 'delete', 'mirror', 'prune'];

const ghApiOptionsThatSend = new Set(['-f', '-F', '--field', '--raw-field', '--input']);

function ghApiAction(args) {
  const method = (valueOf(args, ['-X', '--method']) ?? args.map((arg) => /^-X=?(\w+)$/.exec(arg)?.[1]).find(Boolean))?.toUpperCase();
  if (method === 'DELETE') return 'deletes through gh api';
  if (!args.some((arg) => /\/pulls(?:\/|$)/.test(arg))) return null;
  const writes = method === undefined ? args.some((arg) => ghApiOptionsThatSend.has(arg)) : method !== 'GET';
  return writes ? 'writes a pull request through gh api' : null;
}

function ghAction(args) {
  const [group, verb] = ghSubcommand(args);
  if (group === 'api') return ghApiAction(args);
  if (ghActions.has(`${group} ${verb}`) || verb?.startsWith('delete')) return `runs gh ${group} ${verb}`;
  if (group !== 'repo') return null;
  if (verb === 'create' && args.some((arg) => /^--public(?:=true)?$/.test(arg))) return 'creates a public repository';
  if (verb === 'sync' && args.includes('--force')) return 'overwrites a branch with gh repo sync';
  return verb === 'edit' && args.some((arg) => arg.startsWith('--visibility')) ? 'changes who can see a repository' : null;
}

// git takes any unambiguous start of a long option, so --de deletes.
function isLongOptionThatDestroys(arg) {
  const name = /^--([\w-]+)/.exec(arg)?.[1];
  return name !== undefined && (name.startsWith('force') || pushOptionsThatDestroy.some((option) => option.startsWith(name)));
}

// A push can be undone unless it overwrites or deletes on the remote. What follows -o is a value.
function overwritesOrDeletes(args) {
  return args.some((arg) => isLongOptionThatDestroys(arg) || /^-[^-o]*[fd]/.test(arg) || /^[+:]./.test(arg));
}

function irreversibleAction({ program, args }) {
  if (program === 'gh') return ghAction(args);
  return program === 'git' && gitSubcommand(args) === 'push' && overwritesOrDeletes(args) ? 'overwrites or deletes history on a remote' : null;
}

export const irreversibleOnGitHub = {
  asks(command) {
    const does = irreversibleAction(command);
    return does === null ? null : { does, rule };
  },
};
