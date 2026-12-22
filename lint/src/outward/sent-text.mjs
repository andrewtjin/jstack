import { isAttribution } from '../rules/no-ai-attribution.mjs';
import { hasEmDash } from '../rules/no-em-dash.mjs';

export const noAttributionInSentText = {
  faultInText(text) {
    const credit = text.split('\n').find(isAttribution);
    if (credit === undefined) return null;
    return `it credits a code-generation tool: "${credit.trim()}". Remove the line instead of rewording it; commits, pull requests, issues and comments carry human authorship only.`;
  },
};

export const noEmDashInGitHubText = {
  faultInText: (text, { withGh }) => (withGh && hasEmDash(text) ? 'its text has an em dash. Write a period, a semicolon or a comma instead.' : null),
};
