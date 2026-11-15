const rule = 'no-ai-attribution';

const message = 'this line credits a code-generation tool as author. Remove it instead of rewording it; commits and files carry human authorship only.';

const generatorProduct = String.raw`(?:claude|anthropic|openai|chatgpt|gpt-?\d|copilot|codex|gemini|cursor ?agent|devin|aider|codeium|windsurf|tabnine|codewhisperer|amazon q|deepseek|qwen|grok)`;

const generatorVendorAddress = String.raw`@(?:anthropic\.com|openai\.com|cursor\.com|cognition\.ai|codeium\.com)`;

const generatorTool = String.raw`(?:${generatorProduct}|cursor|claude code)`;

const attributionPatterns = [
  new RegExp(String.raw`co-authored-by:.*(?:\b${generatorProduct}\b|${generatorVendorAddress})`, 'i'),
  /\bclaude-session:/i,
  new RegExp(String.raw`\bgenerated (?:with|by)\b[^\n]{0,40}?\b${generatorTool}\b`, 'i'),
  /\u{1F916}\s*generated/iu,
  /noreply@anthropic\.com/i,
];

export function isAttribution(line) {
  return attributionPatterns.some((pattern) => pattern.test(line));
}

export function checkAttribution(path, lines) {
  return [...lines]
    .filter(([, text]) => isAttribution(text))
    .map(([line]) => ({ path, line, rule, message }));
}
