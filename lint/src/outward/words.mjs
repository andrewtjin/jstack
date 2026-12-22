const gitOptionsWithValue = new Set(['-C', '-c', '--git-dir', '--work-tree', '--namespace', '--exec-path', '--config-env']);

const ghOptionsWithValue = new Set(['-R', '--repo']);

export function valueOf(args, names) {
  const named = args.findIndex((arg) => names.includes(arg));
  if (named !== -1) return args[named + 1];
  return args.flatMap((arg) => names.filter((name) => name.startsWith('--') && arg.startsWith(`${name}=`)).map((name) => arg.slice(name.length + 1)))[0];
}

export function gitSubcommand(args) {
  let index = 0;
  while (index < args.length && args[index].startsWith('-')) index += gitOptionsWithValue.has(args[index]) ? 2 : 1;
  return args[index];
}

// gh takes the repository before either word, and reads new as create.
export function ghSubcommand(args) {
  const [group, verb] = args.filter((arg, index) => !arg.startsWith('-') && !ghOptionsWithValue.has(args[index - 1]));
  return [group, verb === 'new' ? 'create' : verb];
}
