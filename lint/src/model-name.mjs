const modelName = /^(haiku|sonnet|opus|fable|claude-[a-z0-9.-]+)(\[1m\])?$/;

export function isModelName(value) {
  return typeof value === 'string' && modelName.test(value);
}

export function notAModelName(value) {
  return `'${value}' is not a model name; use 'haiku', 'sonnet', 'opus' or a full claude- id`;
}
