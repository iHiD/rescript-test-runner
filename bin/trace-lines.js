// Adds tracer calls to the build's copy of Main.res, so the program reports each line
// as it runs and each variable as it gets its value:
//
//   node trace-lines.js <folder with the built copy of the code> <the runner's folder>
//
// bin/typed-tree.js can also make its edits together with another tracer's, from one read of the tree.
//
// The compiler's typed tree gives the place of every statement, so the calls go in as text,
// on the lines they report, and every line and column the student wrote stays on its line.
//
//   walk(2)                      WorldsTrace.line(8); walk(2)
//   let total = count(3)         let total = WorldsTrace.withVars(9, {WorldsTrace.line(9); count(3)}, total => {"total": total})
//   let walk = steps => {        let walk = steps => {WorldsTrace.vars(3, {"steps": steps}); ...
//   while canMove() {            while {WorldsTrace.line(4); canMove()} {
//   x := x.contents + 1          WorldsTrace.line(5); x := x.contents + 1; WorldsTrace.vars(5, {"x": x})
//
// ReScript uses braces, so text added inside a line can't change which block a statement is in.
// A call that ends a function stays its last expression, so a function that calls itself
// still compiles to a loop.
const fs = require("fs");
const path = require("path");
const tree = require("./typed-tree.js");

const T = "WorldsTrace";
let source;
let insertions;
let seq;

// Text that opens goes in the order it was added, so an outer `{` comes before an inner one.
// Text that closes goes in the reverse order, so an inner `}` comes before an outer one.
const open = (pos, text) => insertions.push({ pos, text, close: false, seq: seq++ });
const close = (pos, text) => insertions.push({ pos, text, close: true, seq: seq++ });

const validName = (name) => /^[a-z][A-Za-z0-9_]*$/.test(name);
const object = (names) => `{${names.map((n) => `"${n}": ${n}`).join(", ")}}`;
const sourceText = (loc) => source.subarray(loc.start, loc.end).toString();

// A statement that changes a variable (`x := e`, `r.field = e`) names it here.
function assigned(node) {
  const k = tree.kind(node);
  const subs = tree.subExpressions(node);
  if (k === "apply" && tree.identifier(subs[0])?.name === "Pervasives!.:=") {
    const target = subs[1] && tree.identifier(subs[1]);
    if (target?.local && validName(target.name)) return target.name;
  }
  if (k === "setfield") {
    const target = subs[0] && tree.identifier(subs[0]);
    if (target?.local && validName(target.name)) return target.name;
  }
  return null;
}

// A call whose result is dropped, with a local variable as its first argument,
// such as `xs->Array.push(3)`, may have changed that variable.
function touched(node) {
  if (tree.kind(node) !== "apply") return null;
  const subs = tree.subExpressions(node);
  const fn = tree.identifier(subs[0]);
  if (!fn || fn.name.startsWith("Pervasives!.")) return null;
  const first = subs[1] && tree.identifier(subs[1]);
  return first?.local && validName(first.name) ? first.name : null;
}

// The names bound by a let, with the pattern as text, so the tracer can bind them again.
function bindings(node) {
  const found = [];
  const walk = (n) => {
    for (const c of n.children) {
      if (c.text === "<def>") {
        found.push({ pattern: c.children.find(tree.isPattern), expr: c.children.find(tree.isExpression) });
      } else if (!tree.isExpression(c) && !tree.isPattern(c)) walk(c);
    }
  };
  walk(node);
  return found;
}

// A let made by the compiler for an optional argument has a value with no place in the file.
const isOptionalArgument = (node) => tree.kind(node) === "let" && bindings(node).every((b) => !b.expr?.loc);

// The compiler places `%raw(`...`)` at the string inside it, and only a string can go there.
const insideExtension = (loc) => /%%?[\w.]+\(\s*$/.test(source.subarray(Math.max(0, loc.start - 40), loc.start).toString());

function visitBinding({ pattern, expr }) {
  if (!expr?.loc || insideExtension(expr.loc)) return;
  if (tree.kind(expr) === "function") return visitFunction(expr);
  const line = pattern?.loc?.line ?? expr.loc.line;
  const names = tree.patternNames(pattern).filter(validName);
  if (names.length > 0 && pattern?.loc) {
    open(expr.loc.start, `${T}.withVars(${line}, {${T}.line(${line}); `);
    close(expr.loc.end, `}, (${sourceText(pattern.loc)}) => ${object(names)})`);
  } else {
    open(expr.loc.start, `{${T}.line(${line}); `);
    close(expr.loc.end, "}");
  }
  visitExpression(expr);
}

// The parameters of a function and the body that uses them. `(a, b) => ...` is a function of `a`
// that returns a function of `b`, and an optional argument adds a let with no place in the file.
function visitFunction(node) {
  const line = node.loc.line;
  const names = [];
  let body = node;
  for (;;) {
    if (tree.kind(body) === "function") {
      const [c] = tree.cases(body);
      if (!c?.body) return;
      names.push(...tree.patternNames(c.pattern));
      body = c.body;
    } else if (isOptionalArgument(body)) {
      for (const b of bindings(body)) names.push(...tree.patternNames(b.pattern));
      body = tree.subExpressions(body).at(-1);
    } else break;
  }
  if (!body?.loc) return;
  visitBody(body, line, names.filter(validName));
}

// A body that starts its own list of statements, with its variables reported first.
function visitBody(body, line, names) {
  const braced = tree.hasBraces(body);
  const report = names.length > 0 ? `${T}.vars(${line}, ${object(names)}); ` : "";
  if (braced) {
    if (report) open(body.loc.start, report);
  } else {
    open(body.loc.start, `{${report}`);
    close(body.loc.end, "}");
  }
  visitStatement(body, { lastLine: null });
}

function visitCases(node) {
  for (const c of tree.cases(node)) {
    if (c.guard) visitExpression(c.guard);
    if (!c.body?.loc) continue;
    visitBody(c.body, c.pattern?.loc?.line ?? c.body.loc.line, tree.patternNames(c.pattern).filter(validName));
  }
}

function lineBefore(node, ctx) {
  const line = node.loc.line;
  if (ctx.lastLine !== line) open(node.loc.start, `${T}.line(${line}); `);
  ctx.lastLine = line;
}

function wrapCondition(cond) {
  open(cond.loc.start, `{${T}.line(${cond.loc.line}); `);
  close(cond.loc.end, "}");
  visitExpression(cond);
}

// A node where a statement can go: the top level, a block, or a body.
function visitStatement(node, ctx, last = true) {
  if (!node?.loc) return visitExpression(node);
  const k = tree.kind(node);
  const subs = tree.subExpressions(node);
  switch (k) {
    case "sequence":
      visitStatement(subs[0], ctx, false);
      visitStatement(subs[1], ctx, last);
      return;
    case "let":
      for (const b of bindings(node)) {
        if (b.expr?.loc) ctx.lastLine = b.pattern?.loc?.line ?? b.expr.loc.line;
        visitBinding(b);
      }
      visitStatement(subs.at(-1), ctx, last);
      return;
    case "ifthenelse":
      ctx.lastLine = node.loc.line;
      return visitIf(node);
    case "while":
      ctx.lastLine = node.loc.line;
      wrapCondition(subs[0]);
      visitStatement(subs[1], { lastLine: null });
      return;
    case "for": {
      lineBefore(node, ctx);
      visitExpression(subs[0]);
      visitExpression(subs[1]);
      const name = tree.kindLine(node).text.match(/^Texp_for "([^"/]+)\//)?.[1];
      const body = subs[2];
      if (name && validName(name) && body?.loc) open(body.loc.start, `${T}.vars(${node.loc.line}, ${object([name])}); `);
      visitStatement(body, { lastLine: null });
      return;
    }
    case "match":
    case "try":
      lineBefore(node, ctx);
      if (k === "match") visitExpression(subs[0]);
      else visitStatement(subs[0], { lastLine: null });
      visitCases(node);
      return;
    default: {
      lineBefore(node, ctx);
      if (k === "function") visitFunction(node);
      else visitChildren(node);
      const name = assigned(node);
      const maybe = name ? null : last ? null : touched(node);
      if (name) close(node.loc.end, `; ${T}.vars(${node.loc.line}, ${object([name])})`);
      if (maybe) close(node.loc.end, `; ${T}.touched(${node.loc.line}, ${object([maybe])})`);
    }
  }
}

function visitIf(node) {
  const [cond, then, otherwise] = tree.subExpressions(node);
  wrapCondition(cond);
  visitStatement(then, { lastLine: cond.loc.line });
  if (!otherwise) return;
  if (tree.kind(otherwise) === "ifthenelse") visitIf(otherwise);
  else visitStatement(otherwise, { lastLine: cond.loc.line });
}

// A node inside an expression. Functions, blocks and branches inside it start their own statements.
function visitExpression(node) {
  if (!node) return;
  const k = tree.kind(node);
  if (k === "function") return node.loc && visitFunction(node);
  if (node.loc && tree.hasBraces(node)) return visitStatement(node, { lastLine: null });
  if (k === "ifthenelse" && node.loc) return visitIf(node);
  if (k === "match" || k === "try" || k === "while" || k === "for" || k === "let" || k === "sequence") {
    if (node.loc) return visitStatement(node, { lastLine: node.loc.line });
  }
  visitChildren(node);
}

function visitChildren(node) {
  tree.subExpressions(node).forEach(visitExpression);
  tree.cases(node).forEach((c) => c.body && visitExpression(c.body));
}

function visitStructure(node, ctx) {
  for (const item of node.children) {
    if (!item.text.startsWith("structure_item (")) {
      if (!tree.isExpression(item) && !tree.isPattern(item)) visitStructure(item, ctx);
      continue;
    }
    const k = item.children[0]?.text ?? "";
    if (k.startsWith("Tstr_eval")) {
      visitStatement(item.children.find(tree.isExpression), ctx, false);
    } else if (k.startsWith("Tstr_value")) {
      for (const b of bindings(item)) {
        if (b.expr?.loc) ctx.lastLine = b.expr.loc.line;
        visitBinding(b);
      }
    } else if (k.startsWith("Tstr_module") || k.startsWith("Tstr_include")) {
      visitStructure(item, ctx);
    }
  }
}

// Returns the tracer's edits for bin/typed-tree.js to make.
function traceLines(root, mainSource) {
  source = mainSource;
  insertions = [];
  seq = 0;
  visitStructure(root, { lastLine: null });
  const files = {};
  for (const file of ["WorldsTrace.res", "WorldsTrace.js"]) {
    files[file] = fs.readFileSync(path.join(__dirname, "worlds-trace", file));
  }
  return { edits: insertions.map(({ pos, text, close, seq }) => ({ start: pos, end: pos, text, close, seq })), files };
}

module.exports = traceLines;

if (require.main === module) {
  const [buildDir, rootDir] = process.argv.slice(2);
  tree.rewrite(buildDir, rootDir, [traceLines]);
}
