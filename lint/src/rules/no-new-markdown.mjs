const rule = 'no-new-markdown';

const message = 'new markdown file. Put the content where it is used instead (code names, tests, --help text) or extend an existing doc; if this path is meant to hold docs, add a glob for it to markdownAllow in .diff-lint.json.';

const defaultAllow = ['README.md', 'CHANGELOG.md', 'LICENSE.md', '**/CLAUDE.md', '**/AGENTS.md', '**/SKILL.md', '**/.claude/skills/**'];

const markdownPath = /\.(?:md|mdx|markdown)$/i;

export function globToRegExp(glob) {
  const source = glob
    .split(/(\*\*\/|\*\*|\*)/)
    .map((part) => {
      if (part === '**/') return '(?:.*/)?';
      if (part === '**') return '.*';
      if (part === '*') return '[^/]*';
      return part.replace(/[.+?^${}()|[\]\\]/g, '\\$&');
    })
    .join('');
  return new RegExp(`^${source}$`);
}

function createsMarkdown(file, allowed) {
  if (!markdownPath.test(file.path)) return false;
  if (file.status === 'A' || file.status === 'C') return true;
  return file.status === 'R' && (!markdownPath.test(file.oldPath) || allowed(file.oldPath));
}

export function checkMarkdown(files, extraAllow) {
  const allow = [...defaultAllow, ...extraAllow].map(globToRegExp);
  const allowed = (path) => allow.some((pattern) => pattern.test(path));
  return files
    .filter((file) => createsMarkdown(file, allowed) && !allowed(file.path))
    .map((file) => ({ path: file.path, line: 1, rule, message }));
}
