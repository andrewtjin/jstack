const modelName = /^(haiku|sonnet|opus|fable|claude-[a-z0-9.-]+)(\[1m\])?$/;

const idOfTier = /^claude-(haiku|sonnet|opus)-/;

const withoutWindow = (name) => name.replace(/\[1m\]$/, '');

export function isModelName(value) {
  return typeof value === 'string' && modelName.test(value);
}

export const tiers = ['haiku', 'sonnet', 'opus', 'fable'];

const tierWord = new RegExp(`\\b(${tiers.join('|')})\\b`);

export function tierOf(name) {
  return name.match(tierWord)?.[1];
}

export function modelNameProblem(value) {
  if (!isModelName(value)) return `'${value}' is not a model name; use 'haiku', 'sonnet', 'opus' or a full claude- id`;
  const tier = value.match(idOfTier)?.[1];
  const current = tier && process.env[`ANTHROPIC_DEFAULT_${tier.toUpperCase()}_MODEL`];
  if (!current || withoutWindow(value) === withoutWindow(current)) return null;
  return `'${value}' is not the ${tier} this machine runs (${current}); write model: '${tier}'`;
}
