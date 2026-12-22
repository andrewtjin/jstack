import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const wordLimit = 5000;

const skillFile = /(?:^|[\\/])SKILL\.md$/;

const frontmatter = /^---\r?\n[\s\S]*?\r?\n---\r?\n/;

const codeSpan = /```[\s\S]*?```|`[^`\n]*`/g;

const date = /(?<![\w/.])(?:(?:0?[1-9]|1[0-2])\/(?:0?[1-9]|[12]\d|3[01])(?:\/\d{2}(?:\d{2})?)?|\d{4}-\d{2}-\d{2})(?![\w/])/g;

const dateAdvice = 'A skill states the rule and its reason, not who said it or when. Cut the date and the name beside it; if the history matters, keep it in the frontmatter metadata or in a file under references/. Write a fraction in words.';

const modelVersion = /\bclaude-(?:haiku|sonnet|opus|fable)-\d(?:[.-]?\w)*/g;

const versionAdvice = "A skill names the tier ('haiku', 'sonnet', 'opus'), not the version, so it stays right when a model ships.";

const lengthAdvice = 'Cut, or move detail into a file under references/ and point to it.';

function datesInProse(text) {
  return text.replace(frontmatter, '').replace(codeSpan, ' ').match(date) ?? [];
}

function modelVersions(text) {
  return text.match(modelVersion) ?? [];
}

function gained(before, after) {
  const unmatched = new Map();
  for (const found of before) unmatched.set(found, (unmatched.get(found) ?? 0) + 1);
  const added = [];
  for (const found of after) {
    const left = unmatched.get(found) ?? 0;
    if (left > 0) unmatched.set(found, left - 1);
    else added.push(found);
  }
  return [...new Set(added)];
}

function wordCount(text) {
  return text.split(/\s+/).filter(Boolean).length;
}

function textOnDisk(path) {
  try {
    return readFileSync(path, 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') return '';
    throw error;
  }
}

function textAfter(toolName, input, before) {
  if (toolName === 'Write') return typeof input.content === 'string' ? input.content : null;
  const { old_string: from, new_string: to } = input;
  if (typeof from !== 'string' || typeof to !== 'string' || from === '' || !before.includes(from)) return null;
  return input.replace_all === true ? before.split(from).join(to) : before.replace(from, () => to);
}

function problemsOf(before, after) {
  const problems = [];
  const dates = gained(datesInProse(before), datesInProse(after));
  if (dates.length > 0) problems.push(`it adds ${dates.length === 1 ? 'a date' : 'dates'} outside the frontmatter and code spans: ${dates.join(', ')}. ${dateAdvice}`);
  const versions = gained(modelVersions(before), modelVersions(after));
  if (versions.length > 0) problems.push(`it adds ${versions.length === 1 ? 'a model version' : 'model versions'}: ${versions.join(', ')}. ${versionAdvice}`);
  const size = wordCount(after);
  const growth = size - wordCount(before);
  if (size > wordLimit && growth > 0) problems.push(`the file would be ${size.toLocaleString('en-US')} words, ${growth.toLocaleString('en-US')} more than now; the limit is ${wordLimit.toLocaleString('en-US')}. ${lengthAdvice}`);
  return problems;
}

export function skillEditVerdict(toolName, toolInput, cwd) {
  const input = typeof toolInput === 'object' && toolInput !== null ? toolInput : {};
  if (toolName !== 'Write' && toolName !== 'Edit') return null;
  if (typeof input.file_path !== 'string' || !skillFile.test(input.file_path)) return null;
  const before = textOnDisk(resolve(cwd, input.file_path));
  const after = textAfter(toolName, input, before);
  if (after === null) return null;
  const problems = problemsOf(before, after);
  if (problems.length === 0) return null;
  return { block: [`skill-text: ${toolName} blocked. This change to ${input.file_path} breaks the rules for skill text:`, ...problems.map((problem) => `  ${problem}`)].join('\n') };
}
