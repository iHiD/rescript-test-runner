// Reads the typed tree of Main.res, as the compiler prints it with `bsc -bs-loc -dtypedtree`.
// The dump gives every expression and pattern its place in the file, and every name
// the thing it refers to, such as `Stdlib!.Console.log` or `total/1017`.
//
// Each line of the dump is one node, and the lines under it that are indented further
// are its children. A node such as
//
//   expression (/build/Main.res[17,247+4]../build/Main.res[17,247+10])
//
// is placed from byte 251 to byte 257 of the file: the line's first byte, plus the column.
const fs = require("fs");
const path = require("path");
const { spawnSync } = require("child_process");

const place = /\((\S*?)\[(\d+),(\d+)\+(-?\d+)\]\.\.(\S*?)\[(\d+),(\d+)\+(-?\d+)\]\)( ghost)?/;

// Builds the program's folder with the build's own compiler arguments, and returns the dump's text.
// The folder must have been built once, so the compiler finds Main.ast and the other modules.
function dump(buildDir, rescriptDir) {
  const { rescript, bsc, env } = compiler(rescriptDir);
  const args = spawnSync(rescript, ["compiler-args", "Main.res"], { cwd: buildDir, encoding: "utf8", env });
  if (args.status !== 0) throw new Error(`rescript compiler-args failed: ${args.stderr}`);
  const compilerArgs = JSON.parse(args.stdout).compiler_args;
  if (env.RESCRIPT_RUNTIME && !compilerArgs.includes("-runtime-path")) compilerArgs.unshift("-runtime-path", env.RESCRIPT_RUNTIME);
  const result = spawnSync(bsc, ["-bs-loc", "-dtypedtree", ...compilerArgs], {
    cwd: path.join(buildDir, "lib", "bs"),
    encoding: "utf8",
    maxBuffer: 1 << 30,
  });
  if (result.status !== 0) throw new Error(`bsc -dtypedtree failed: ${result.stderr || result.error}`);
  return result.stdout + result.stderr;
}

// The commands in node_modules/.bin are Node scripts that start the compiler's own binaries,
// and each one takes about 100 ms while Node starts. Where the binaries are there, they are
// called directly, with the place of the compiler's run-time library, as the Node scripts do.
function compiler(rescriptDir) {
  const modules = path.resolve(rescriptDir, "node_modules");
  const scope = path.join(modules, "@rescript");
  for (const name of fs.existsSync(scope) ? fs.readdirSync(scope) : []) {
    const bin = path.join(scope, name, "bin");
    if (fs.existsSync(path.join(bin, "rescript.exe")) && fs.existsSync(path.join(bin, "bsc.exe"))) {
      const runtime = fs.realpathSync(path.join(scope, "runtime"));
      return {
        rescript: path.join(bin, "rescript.exe"),
        bsc: path.join(bin, "bsc.exe"),
        env: { ...process.env, RESCRIPT_RUNTIME: runtime },
      };
    }
  }
  return { rescript: path.join(modules, ".bin", "rescript"), bsc: path.join(modules, ".bin", "bsc"), env: process.env };
}

// Turns the dump's text into a tree of { text, children, loc, ghost }.
// `loc` is { line, start, end } in bytes of Main.res, for nodes placed in Main.res.
function parse(text, mainFile) {
  const root = { text: "", children: [], indent: -1 };
  const stack = [root];
  for (const raw of text.split("\n")) {
    if (raw.trim() === "") continue;
    const indent = raw.length - raw.trimStart().length;
    const node = { text: raw.trim(), children: [], indent };
    const m = node.text.match(place);
    if (m) {
      node.ghost = Boolean(m[9]);
      if (!node.ghost && path.basename(m[1]) === path.basename(mainFile) && m[1] === m[5]) {
        node.loc = {
          line: Number(m[2]),
          start: Number(m[3]) + Number(m[4]),
          endLine: Number(m[6]),
          end: Number(m[7]) + Number(m[8]),
        };
      }
    }
    while (stack.at(-1).indent >= indent) stack.pop();
    stack.at(-1).children.push(node);
    stack.push(node);
  }
  return root;
}

function read(buildDir, rescriptDir) {
  const mainFile = path.join(buildDir, "Main.res");
  return parse(dump(buildDir, rescriptDir), mainFile);
}

const isExpression = (node) => node.text.startsWith("expression (");
const isPattern = (node) => node.text.startsWith("pattern (");

// The word after "Texp_" for an expression, such as "apply" or "let".
function kind(node) {
  const line = node.children.find((c) => c.text.startsWith("Texp_"));
  return line ? line.text.slice(5).split(" ")[0] : "";
}

function kindLine(node) {
  return node.children.find((c) => c.text.startsWith("Texp_"));
}

function hasBraces(node) {
  return node.children.some((c) => c.text === 'attribute "res.braces"');
}

// The expressions directly inside a node, in order, without looking inside them.
function subExpressions(node) {
  const found = [];
  const walk = (n) => {
    for (const c of n.children) {
      if (isExpression(c)) found.push(c);
      else if (!isPattern(c)) walk(c);
    }
  };
  walk(node);
  return found;
}

// The <case> nodes directly inside a node (a function's parameter, a switch's cases).
function cases(node) {
  const found = [];
  const walk = (n) => {
    for (const c of n.children) {
      if (c.text === "<case>") found.push(c);
      else if (!isExpression(c) && !isPattern(c)) walk(c);
    }
  };
  walk(node);
  return found.map((c) => ({
    pattern: c.children.find(isPattern),
    guard: c.children.find((g) => g.text === "<when>")?.children.find(isExpression),
    body: c.children.filter(isExpression).at(-1),
  }));
}

// The names a pattern binds, as the student wrote them.
function patternNames(pattern) {
  const names = [];
  const walk = (n) => {
    const m = n.text.match(/^Tpat_(?:var|alias) "([^"/]+)\/\d+"/) || n.text.match(/^Tpat_alias.* "([^"/]+)\/\d+"$/);
    if (m && !m[1].startsWith("_")) names.push(m[1]);
    n.children.forEach(walk);
  };
  if (pattern) walk(pattern);
  return [...new Set(names)];
}

// The name an identifier refers to: a local name such as "total" (with `local` set),
// or a qualified one such as "Stdlib!.Console.log".
function identifier(node) {
  const line = kindLine(node);
  const m = line && line.text.match(/^Texp_ident "(.*)"$/);
  if (!m) return null;
  const local = m[1].match(/^([^.!]+)\/\d+$/);
  return local ? { name: local[1], local: true } : { name: m[1], local: false };
}

// Changes the build's copy of Main.res with one or more tracers, from one read of its typed tree:
//
//   node typed-tree.js <folder with the built copy of the code> <the runner's folder> trace-lines.js trace-prints.js
//
// Each tracer is a function of the tree and the source. It returns its edits, each with the bytes
// of the source it replaces, from `start` to `end`, and the files it adds to the folder:
//
//   { edits: [{ start: 120, end: 120, text: "WorldsTrace.line(8); " }], files: { "WorldsTrace.res": "..." } }
//
// An edit that inserts text, with `start` equal to `end`, can be an opening or a `close`. Openings
// at one place go in the order of their `seq`, so an outer `{` comes before an inner one, and
// closings go in the reverse order, so an inner `}` comes before an outer one. Closings go before
// openings, and both go before text that replaces the bytes there. If two edits change the same
// bytes, the tracers can't be used together, and the copy is left as it was.
function rewrite(buildDir, rescriptDir, tracers) {
  const mainFile = path.join(buildDir, "Main.res");
  const source = fs.readFileSync(mainFile);
  const root = read(buildDir, rescriptDir);
  const edits = [];
  const files = {};
  tracers.forEach((tracer, order) => {
    const result = tracer(root, source);
    result.edits.forEach((edit, i) => edits.push({ seq: i, ...edit, order }));
    Object.assign(files, result.files);
  });
  const rank = (e) => (e.start < e.end ? 2 : e.close ? 0 : 1);
  edits.sort((a, b) => a.start - b.start || rank(a) - rank(b) || a.order - b.order || (a.close ? b.seq - a.seq : a.seq - b.seq));
  const parts = [];
  let at = 0;
  for (const { start, end, text } of edits) {
    if (start < at) throw new Error(`two edits change the bytes at ${start}`);
    parts.push(source.subarray(at, start), Buffer.from(text));
    at = end;
  }
  parts.push(source.subarray(at));
  fs.writeFileSync(mainFile, Buffer.concat(parts));
  for (const [name, content] of Object.entries(files)) fs.writeFileSync(path.join(buildDir, name), content);
}

module.exports = { read, parse, dump, rewrite, kind, kindLine, hasBraces, subExpressions, cases, patternNames, identifier, isExpression, isPattern };

if (require.main === module) {
  const [buildDir, rescriptDir, ...names] = process.argv.slice(2);
  rewrite(buildDir, rescriptDir, names.map((name) => require(path.join(__dirname, name))));
}
