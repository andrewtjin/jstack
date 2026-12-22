import ts from 'typescript';
import { isModelName, modelNameProblem } from './model-name.mjs';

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
  const names = new Map();
  for (const statement of source.statements) {
    if (!ts.isVariableStatement(statement) || (statement.declarationList.flags & ts.NodeFlags.Const) === 0) continue;
    for (const { name, initializer } of statement.declarationList.declarations) {
      if (ts.isIdentifier(name) && initializer !== undefined && ts.isStringLiteralLike(initializer) && isModelName(initializer.text)) names.set(name.text, initializer.text);
    }
  }
  return names;
}

function unmodelled(problem) {
  return { problem, names: [] };
}

function named(name) {
  return { problem: modelNameProblem(name), names: [name] };
}

function fixedModels(value, scope) {
  if (ts.isParenthesizedExpression(value)) return fixedModels(value.expression, scope);
  if (ts.isConditionalExpression(value)) {
    const whenTrue = fixedModels(value.whenTrue, scope);
    const whenFalse = fixedModels(value.whenFalse, scope);
    return { problem: whenTrue.problem ?? whenFalse.problem, names: [...whenTrue.names, ...whenFalse.names] };
  }
  if (ts.isStringLiteralLike(value)) return named(value.text);
  if (!ts.isIdentifier(value) || !scope.constants.has(value.text)) return unmodelled(notFixed);
  // A name declared twice may be shadowed where it is used, so only a name declared once is trusted.
  if (scope.declarations.get(value.text) !== 1) return unmodelled(`${value.text} is declared more than once, so its value here cannot be told; give the const a name used nowhere else`);
  return named(scope.constants.get(value.text));
}

function isModelProperty(property) {
  const name = property.name;
  return name !== undefined && (ts.isIdentifier(name) || ts.isStringLiteralLike(name)) && name.text === 'model';
}

function canReplaceModel(property) {
  return ts.isSpreadAssignment(property) || (property.name !== undefined && ts.isComputedPropertyName(property.name));
}

function modelsOfAgent(options, scope) {
  if (options === undefined) return unmodelled("agent() has no options, so it would run on the caller's model; add { model: '...' }");
  if (!ts.isObjectLiteralExpression(options)) return unmodelled("the options of agent() are not written out in the call, so its model cannot be read; pass an object literal, and let a wrapper add the model itself: agent(prompt, { ...options, model: 'sonnet' })");
  const index = options.properties.findLastIndex(isModelProperty);
  if (index === -1) return unmodelled("agent() sets no model, so it would run on the caller's model; add model: '...'");
  if (options.properties.slice(index + 1).some(canReplaceModel)) return unmodelled('a spread or computed key after model can replace it; put model last');
  const property = options.properties[index];
  if (ts.isPropertyAssignment(property)) return fixedModels(property.initializer, scope);
  return ts.isShorthandPropertyAssignment(property) ? fixedModels(property.name, scope) : unmodelled(notFixed);
}

function isCalledDirectly(identifier) {
  return ts.isCallExpression(identifier.parent) && identifier.parent.expression === identifier;
}

function isValueReference(identifier) {
  const parent = identifier.parent;
  if (parent.name === identifier) return ts.isShorthandPropertyAssignment(parent);
  return parent.propertyName !== identifier && parent.label !== identifier;
}

export function scriptFindings(text, needsAGo) {
  const source = ts.createSourceFile('workflow.js', text, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
  const scope = { constants: topLevelModelConstants(source), declarations: declarationCounts(source) };
  const problems = [];
  const needingAGo = [];
  const placeOf = (node) => {
    const { line, character } = source.getLineAndCharacterOfPosition(node.getStart(source));
    return `line ${line + 1}, column ${character + 1}`;
  };
  const report = (node, problem) => problems.push(`${placeOf(node)}: ${problem}`);
  const visit = (node) => {
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && startersOfAgents.has(node.expression.text)) {
      const { problem, names } = node.expression.text === 'agent' ? modelsOfAgent(node.arguments[1], scope) : unmodelled('workflow() starts agents from a script that cannot be read here; write its agent() calls into this script');
      if (problem) report(node, problem);
      else if (names.some(needsAGo)) needingAGo.push(placeOf(node));
    } else if (ts.isIdentifier(node) && startersOfAgents.has(node.text) && !scope.declarations.has(node.text) && !isCalledDirectly(node) && isValueReference(node)) {
      report(node, `${node.text} is handed on instead of called, so the agents it starts cannot be checked; call ${node.text}() directly`);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return { problems, needingAGo };
}
