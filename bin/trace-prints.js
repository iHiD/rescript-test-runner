// Gives each print in the build's copy of Main.res the line it is on:
//
//   node trace-prints.js <folder with the built copy of the code> <the runner's folder>
//
// bin/typed-tree.js can also make its edits together with another tracer's, from one read of the tree.
//
// The compiler's typed tree says where Main.res names each of the standard print functions,
// so a function of the student's own called `log` is left alone. Each use is replaced with
// a function of WorldsPrints.res that knows its line:
//
//   Console.log(greet("Bob"))        WorldsPrints.L6.log(greet("Bob"))
//
//   module L6 = {
//     let log = (a) => WorldsStdout.at(6, () => Stdlib.Console.log(a))
//   }
//
// The line is fixed where the print is named, so it is right when a call has just returned
// into the line, and when the print is passed as a value, as in `xs->Array.forEach(Console.log)`.
const fs = require("fs");
const path = require("path");
const tree = require("./typed-tree.js");

// The functions that print to the output, with how many arguments each takes.
const prints = new Map();
for (const name of ["log", "info", "debug"]) {
  prints.set(`Stdlib!.Console.${name}`, { name, call: `Stdlib.Console.${name}`, arity: 1 });
  prints.set(`Stdlib!.Console.${name}Many`, { name: `${name}Many`, call: `Stdlib.Console.${name}Many`, arity: 1 });
  for (let n = 2; n <= 6; n++) {
    prints.set(`Stdlib!.Console.${name}${n}`, { name: `${name}${n}`, call: `Stdlib.Console.${name}${n}`, arity: n });
  }
}
prints.set("Js!.log", { name: "jsLog", call: "Js.log", arity: 1 });
prints.set("Js!.logMany", { name: "jsLogMany", call: "Js.logMany", arity: 1 });
for (let n = 2; n <= 4; n++) prints.set(`Js!.log${n}`, { name: `jsLog${n}`, call: `Js.log${n}`, arity: n });

// Returns the tracer's edits for bin/typed-tree.js to make.
function tracePrints(root) {
  const uses = [];
  const walk = (node) => {
    if (tree.isExpression(node) && node.loc) {
      const id = tree.identifier(node);
      const print = id && !id.local && prints.get(id.name);
      if (print) uses.push({ ...node.loc, print });
    }
    node.children.forEach(walk);
  };
  walk(root);

  // One module for each line that prints, with the print functions used on it.
  const lines = new Map();
  for (const { line, print } of uses) {
    if (!lines.has(line)) lines.set(line, new Map());
    lines.get(line).set(print.name, print);
  }
  const modules = [...lines].map(([line, used]) => {
    const functions = [...used.values()].map(({ name, call, arity }) => {
      const args = Array.from({ length: arity }, (_, i) => `a${i}`).join(", ");
      return `  let ${name} = (${args}) => WorldsStdout.at(${line}, () => ${call}(${args}))\n`;
    });
    return `module L${line} = {\n${functions.join("")}}\n`;
  });

  const edits = uses.map(({ line, start, end, print }) => ({ start, end, text: `WorldsPrints.L${line}.${print.name}` }));
  const files = { "WorldsPrints.res": modules.join("") };
  for (const file of ["WorldsStdout.res", "WorldsStdout.js"]) {
    files[file] = fs.readFileSync(path.join(__dirname, "worlds-stdout", file));
  }
  return { edits, files };
}

module.exports = tracePrints;

if (require.main === module) {
  const [buildDir, rootDir] = process.argv.slice(2);
  tree.rewrite(buildDir, rootDir, [tracePrints]);
}
