import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { irreversibleOnGitHub } from './outward/github.mjs';
import { packagePublish } from './outward/publish.mjs';
import { billableRunpod } from './outward/runpod.mjs';
import { noAttributionInSentText, noEmDashInGitHubText } from './outward/sent-text.mjs';

export const core = {
  diffLint: ['terse-comments', 'no-ai-attribution', 'no-new-markdown', 'no-empty-files', 'no-stray-bytes', 'no-em-dash'],
  modelsThatNeedAGo: ['fable'],
  outwardAction: { irreversibleOnGitHub, packagePublish, billableRunpod, noAttributionInSentText, noEmDashInGitHubText },
};

const ownSetup = fileURLToPath(new URL('../setup/index.mjs', import.meta.url));

// JSTACK_SETUP names another setup file; set to nothing, it leaves the core as it is.
export async function loadSetup() {
  const path = process.env.JSTACK_SETUP ?? (existsSync(ownSetup) ? ownSetup : '');
  if (path === '') return core;
  const { default: setup } = await import(pathToFileURL(resolve(path)).href);
  if (typeof setup !== 'function') throw new Error(`the setup ${path} must export by default a function that takes the core rules and returns the rules to run`);
  const chosen = setup(core);
  const missing = Object.keys(core).filter((part) => chosen?.[part] === undefined);
  if (missing.length > 0) throw new Error(`the setup ${path} returns no ${missing.join(', ')}; spread the core it is given and change only what differs`);
  return chosen;
}
