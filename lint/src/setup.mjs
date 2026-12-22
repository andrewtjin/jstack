import { irreversibleOnGitHub } from './outward/github.mjs';
import { packagePublish } from './outward/publish.mjs';
import { billableRunpod } from './outward/runpod.mjs';
import { noAttributionInSentText, noEmDashInGitHubText } from './outward/sent-text.mjs';

export const core = {
  outwardAction: { irreversibleOnGitHub, packagePublish, billableRunpod, noAttributionInSentText, noEmDashInGitHubText },
};
