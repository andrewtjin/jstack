import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const helperPath = fileURLToPath(new URL('./python_comments.py', import.meta.url));

export function pythonCommentSpans(sources, pythonCommand) {
  const result = spawnSync(pythonCommand, ['-I', helperPath], {
    input: JSON.stringify(sources),
    encoding: 'utf8',
    maxBuffer: 1 << 30,
  });
  if (result.error || result.status !== 0) return null;
  return JSON.parse(result.stdout);
}
