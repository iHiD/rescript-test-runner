// ReScript gives a function no way to learn the line it was called from, and
// the compiler writes no source maps. The test runner's build script runs this
// file between two builds:
//
//   node preprocess.js <folder with a copy of the code> <the rescript command>
//
// This file asks the compiler where Main.res uses each of a world's functions.
// It marks them all as deprecated and builds, and the compiler warns about each
// use with its position. Then it gives each use a name of its own in
// InteropLines.res, such as `let l7_move = Interop.at(7, Maze.move)`, and puts
// that name in Main.res. The second build compiles the result.
const fs = require("fs");
const path = require("path");
const { execFileSync } = require("child_process");

const [sourceDir, rescript] = process.argv.slice(2);
const mainFile = path.join(sourceDir, "Main.res");

// An interface file for each world's module, with every function deprecated.
// The message says which function it is, because `M.move` can be `Maze.move`.
const interfaces = [];
for (const file of fs.readdirSync(sourceDir)) {
  if (!file.endsWith(".res") || file === "Main.res" || file === "Interop.res") continue;
  const module = file.slice(0, -".res".length);
  const source = fs.readFileSync(path.join(sourceDir, file), "utf8");
  const lines = [...source.matchAll(/^let (\w+) = \((.*)\): (\w+) =>$/gm)].map(([, name, args, returns]) => {
    const types = args.split(", ").filter(Boolean).map((arg) => arg.split(": ")[1]);
    return `@deprecated("interop:${module}.${name}")\nlet ${name}: (${types.join(", ") || "unit"}) => ${returns}\n`;
  });
  if (lines.length === 0) continue;
  interfaces.push(path.join(sourceDir, `${module}.resi`));
  fs.writeFileSync(interfaces.at(-1), lines.join(""));
}
if (interfaces.length === 0) process.exit(0);

try {
  execFileSync(rescript, ["build"], { cwd: sourceDir, stdio: "ignore" });
} finally {
  interfaces.forEach((file) => fs.unlinkSync(file));
}

// Each warning names its place as `Main.res:7:5-8`: the line, then the first and last character,
// counted as a JavaScript string counts them.
const uses = [];
const log = fs.readFileSync(path.join(sourceDir, "lib", "bs", ".compiler.log"), "utf8");
for (const warning of log.split("Warning number ").slice(1)) {
  const place = warning.match(/^3\n\s*(.*):(\d+):(\d+)-(\d+)\n/);
  const target = warning.match(/\n\s*interop:(\w+\.\w+)\n/);
  if (!place || !target || path.resolve(place[1]) !== path.resolve(mainFile)) continue;
  uses.push({ line: Number(place[2]), start: Number(place[3]) - 1, end: Number(place[4]), target: target[1] });
}
if (uses.length === 0) process.exit(0);

const names = new Map();
const lines = fs.readFileSync(mainFile, "utf8").split("\n");
for (const { line, start, end, target } of uses.sort((a, b) => b.line - a.line || b.start - a.start)) {
  const name = `l${line}_${target.replace(".", "_")}`;
  names.set(name, `let ${name} = Interop.at(${line}, ${target})\n`);
  const text = lines[line - 1];
  lines[line - 1] = text.slice(0, start) + `InteropLines.${name}` + text.slice(end);
}
fs.writeFileSync(mainFile, lines.join("\n"));
fs.writeFileSync(path.join(sourceDir, "InteropLines.res"), [...names.values()].join(""));
