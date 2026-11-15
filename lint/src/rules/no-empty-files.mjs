import { posix } from 'node:path';
import { globToRegExp } from './no-new-markdown.mjs';

const rule = 'no-empty-files';

const message = 'new empty file. Mistyped shell commands and redirections leave these behind; delete it, or if it is meant to be empty add a glob for it to emptyFilesAllow in .diff-lint.json.';

const placeholders = new Set(['__init__.py', '.gitkeep', '.keep', 'py.typed', '.nojekyll']);

export function checkEmptyFiles(files, extraAllow) {
  const allow = extraAllow.map(globToRegExp);
  return files
    .filter((file) => file.status === 'A' && file.added.size === 0 && file.read() === '')
    .filter((file) => !placeholders.has(posix.basename(file.path)) && !allow.some((glob) => glob.test(file.path)))
    .map((file) => ({ path: file.path, line: 1, rule, message }));
}
