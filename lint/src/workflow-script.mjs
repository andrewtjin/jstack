import ts from 'typescript';
import { isModelName, notAModelName } from './model-name.mjs';

const notFixed = "the model is not fixed; write it in the call as a model name in quotes, a top-level const set to one, or a choice between those, such as model: hard ? 'opus' : 'sonnet'";

const startersOfAgents = new Set(['agent', 'workflow']);

function isNamedDeclaration(node) {
  const declares = ts.isVariableDeclaration(node) || ts.isParameter(node) || ts.isBindingElement(node) || ts.isFunctionDeclaration(node) || ts.isFunctionExpression(node) || ts.isClassDeclaration(node) || ts.isClassExpression(node);
  return declares && node.name !== undefined && ts.isIdentifier(node.name);
}

function declarationCounts(source) {
  const counts = new Map();
  const visit = (node) => {
    if (isNamedDeclaration(node)) counts.set(node.name.text, (counts.get(node.name.text) ?? 0) + 1);
    ts.forEachChild(node, visit);
  };
  visit(source);
  return counts;
}

function topLevelModelConstants(source) {
  const names = new Set();
  for (const statement of source.statements) {
    if (!ts.isVariableStatement(statement) || (statement.declarationList.flags & ts.NodeFlags.Const) === 0) continue;
    for (const { name, initializer } of statement.declarationList.declarations) {
      if (ts.isIdentifier(name) && initializer !== undefined && ts.isStringLiteralLike(initializer) && isModelName(initializer.text)) names.add(name.text);
    }
  }
  return names;
}

function modelProblem(value, scope) {
  if (ts.isParenthesizedExpression(value)) return modelProblem(value.expression, scope);
  if (ts.isConditionalExpression(value)) return modelProblem(value.whenTrue, scope) ?? modelProblem(value.whenFalse, scope);
  if (ts.isStringLiteralLike(value)) return isModelName(value.text) ? null : notAModelName(value.text);
  if (!ts.isIdentifier(value) || !scope.constants.has(value.text)) return notFixed;
  // A name declared twice may be shadowed where it is used, so only a name declared once is trusted.
  return scope.declarations.get(value.text) === 1 ? null : `${value.text} is declared more than once, so its value here cannot be told; give the const a name used nowhere else`;
}

function isModelProperty(property) {
  const name = property.name;
  return name !== undefined && (ts.isIdentifier(name) || ts.isStringLiteralLike(name)) && name.text === 'model';
}

function canReplaceModel(property) {
  return ts.isSpreadAssignment(property) || (property.name !== undefined && ts.isComputedPropertyName(property.name));
}

function optionsProblem(options, scope) {
  if (options === undefined) return "agent() has no options, so it would run on the caller's model; add { model: '...' }";
  if (!ts.isObjectLiteralExpression(options)) return "the options of agent() are not written out in the call, so its model cannot be read; pass an object literal, and let a wrapper add the model itself: agent(prompt, { ...options, model: 'sonnet' })";
  const index = options.properties.findLastIndex(isModelProperty);
  if (index === -1) return "agent() sets no model, so it would run on the caller's model; add model: '...'";
  if (options.properties.slice(index + 1).some(canReplaceModel)) return 'a spread or computed key after model can replace it; put model last';
  const property = options.properties[index];
  if (ts.isPropertyAssignment(property)) return modelProblem(property.initializer, scope);
  return ts.isShorthandPropertyAssignment(property) ? modelProblem(property.name, scope) : notFixed;
}

function isCalledDirectly(identifier) {
  return ts.isCallExpression(identifier.parent) && identifier.parent.expression === identifier;
}

function isValueReference(identifier) {
  const parent = identifier.parent;
  if (parent.name === identifier) return ts.isShorthandPropertyAssignment(parent);
  return parent.propertyName !== identifier && parent.label !== identifier;
}

export function scriptProblems(text) {
  const source = ts.createSourceFile('workflow.js', text, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
  const scope = { constants: topLevelModelConstants(source), declarations: declarationCounts(source) };
  const problems = [];
  const report = (node, problem) => {
    const { line, character } = source.getLineAndCharacterOfPosition(node.getStart(source));
    problems.push(`line ${line + 1}, column ${character + 1}: ${problem}`);
  };
  const visit = (node) => {
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && startersOfAgents.has(node.expression.text)) {
      const problem = node.expression.text === 'agent' ? optionsProblem(node.arguments[1], scope) : 'workflow() starts agents from a script that cannot be read here; write its agent() calls into this script';
      if (problem) report(node, problem);
    } else if (ts.isIdentifier(node) && startersOfAgents.has(node.text) && !scope.declarations.has(node.text) && !isCalledDirectly(node) && isValueReference(node)) {
      report(node, `${node.text} is handed on instead of called, so the agents it starts cannot be checked; call ${node.text}() directly`);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return problems;
}
