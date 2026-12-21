const recommended = /\(Recommended\)\s*$/;

function carriesRecommendation(question) {
  return Array.isArray(question?.options) && question.options.some((option) => typeof option?.label === 'string' && recommended.test(option.label));
}

export function questionVerdict(toolName, toolInput) {
  if (toolName !== 'AskUserQuestion' || !Array.isArray(toolInput?.questions)) return null;
  const bare = toolInput.questions.filter((question) => !carriesRecommendation(question));
  if (bare.length === 0) return null;
  const listed = bare.map((question) => `  "${question?.question}" has none; put your pick first, end its label with (Recommended), and give the reason for this project in its description`);
  return { block: ['recommendation: AskUserQuestion blocked. Every question with options carries a recommended choice:', ...listed].join('\n') };
}
