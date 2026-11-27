import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import ts from 'typescript';

function isText(value) {
  return typeof value === 'string' && value.trim() !== '';
}

function isFixed(value, constants) {
  if (ts.isParenthesizedExpression(value)) return isFixed(value.expression, constants);
  if (ts.isConditionalExpression(value)) return isFixed(value.whenTrue, constants) && isFixed(value.whenFalse, constants);
  if (ts.isIdentifier(value)) return constants.has(value.text);
  return ts.isStringLiteralLike(value) && isText(value.text);
}

function isNamedDeclaration(node) {
  return (ts.isVariableDeclaration(node) || ts.isParameter(node) || ts.isBindingElement(node) || ts.isFunctionDeclaration(node)) && node.name !== undefined && ts.isIdentifier(node.name);
}

function literalConstants(source) {
  const declarations = new Map();
  const literal = new Set();
  const visit = (node) => {
    if (isNamedDeclaration(node)) {
      const name = node.name.text;
      declarations.set(name, (declarations.get(name) ?? 0) + 1);
      const isConst = ts.isVariableDeclaration(node) && (node.parent.flags & ts.NodeFlags.Const) !== 0;
      if (isConst && node.initializer !== undefined && isFixed(node.initializer, new Set())) literal.add(name);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  // A name declared twice may be shadowed where it is used, so only a name declared once is trusted.
  return new Set([...literal].filter((name) => declarations.get(name) === 1));
}

function isModelProperty(property) {
  const name = property.name;
  return name !== undefined && (ts.isIdentifier(name) || ts.isStringLiteralLike(name)) && name.text === 'model';
}

function optionsProblem(options, constants) {
  if (options === undefined) return "agent() has no options, so it would run on the caller's model";
  if (!ts.isObjectLiteralExpression(options)) return 'the options of agent() are not written out in the call, so its model cannot be read';
  const index = options.properties.findLastIndex(isModelProperty);
  if (index === -1) return "agent() sets no model, so it would run on the caller's model";
  if (options.properties.slice(index + 1).some(ts.isSpreadAssignment)) return 'a spread after model can replace it; put model last';
  const property = options.properties[index];
  if (!ts.isPropertyAssignment(property) || !isFixed(property.initializer, constants)) return 'the model of agent() is neither a string literal nor a const set to one';
  return null;
}

function isPassedAround(identifier) {
  const parent = identifier.parent;
  if (ts.isCallExpression(parent) && parent.expression === identifier) return false;
  if (parent.name === identifier) return ts.isShorthandPropertyAssignment(parent);
  return parent.propertyName !== identifier;
}

function scriptProblems(text) {
  const source = ts.createSourceFile('workflow.js', text, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
  const constants = literalConstants(source);
  const problems = [];
  const report = (node, problem) => problems.push(`line ${source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1}: ${problem}`);
  const visit = (node) => {
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression)) {
      const problem = node.expression.text === 'agent' ? optionsProblem(node.arguments[1], constants) : null;
      if (problem) report(node, problem);
      if (node.expression.text === 'workflow') report(node, 'workflow() starts agents from a script that cannot be read here; write its agent() calls into this script');
    } else if (ts.isIdentifier(node) && node.text === 'agent' && isPassedAround(node)) {
      report(node, 'agent is passed around instead of called, so its model cannot be read; call agent() directly');
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return problems;
}

function workflowProblems(input, cwd) {
  if (isText(input.scriptPath)) {
    const path = resolve(cwd, input.scriptPath);
    try {
      return scriptProblems(readFileSync(path, 'utf8'));
    } catch (error) {
      return [`${path} cannot be read (${error.code ?? error.message}), so its agents' models cannot be checked`];
    }
  }
  if (isText(input.name)) return ["a workflow run by name cannot be read here, so its agents' models cannot be checked; run its script with scriptPath"];
  if (isText(input.script)) return scriptProblems(input.script);
  return ['the call carries no script to check'];
}

function agentProblems(input) {
  if (input.subagent_type === 'fork') return ["a fork always runs on the caller's model; start a fresh agent and give it a model"];
  if (!isText(input.model)) return ["the call sets no model, so the agent would run on the caller's model"];
  return [];
}

const checksByTool = new Map([
  ['Agent', agentProblems],
  ['Task', agentProblems],
  ['Workflow', workflowProblems],
]);

export function blockedDispatch(toolName, toolInput, cwd) {
  const problems = checksByTool.get(toolName)?.(toolInput ?? {}, cwd) ?? [];
  if (problems.length === 0) return null;
  return [`agent-model: ${toolName} blocked. Every agent needs a fixed model, written in the call:`, ...problems.map((problem) => `  ${problem}`), "Set model to 'haiku', 'sonnet' or 'opus' and call again."].join('\n');
}
