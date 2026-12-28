// Sends an error that stops the program to the caller, as an @error_raised event and one
// @error_frame_added event for each frame of Main.res on its stack. bin/run-program.sh loads
// this file with `node -r` before the program, and keeps the calls pipe open as file descriptor 9.
//
// ReScript 12 writes no source maps, so a JavaScript stack names lines of Main.res.js.
// If the build added tracer calls such as `WorldsTrace.line(7)`, the nearest one before a frame's
// place in Main.res.js gives its line in Main.res. Otherwise a frame gets the line that defines
// its function, and the error gets the line of its innermost frame.
const fs = require("fs");
const path = require("path");
const util = require("util");

// Long recursion fills the stack, and the frames near the top are the student's own.
Error.stackTraceLimit = 100;

const escape = (text) => String(text).replace(/\\/g, "\\\\").replace(/\t/g, "\\t").replace(/\n/g, "\\n").replace(/\r/g, "\\r");

// The exceptions of ReScript's standard library whose argument is their message.
const withMessage = new Set(["Failure", "Invalid_argument", "Sys_error"]);

// A ReScript exception is an object with its name in RE_EXN_ID, its arguments in _1, _2 and on,
// and a JavaScript Error made where it was thrown. Any other error is a JavaScript one.
function describe(error) {
  if (error && typeof error === "object" && "RE_EXN_ID" in error) {
    const type = String(error.RE_EXN_ID).replace(/^Main\./, "");
    const args = Object.keys(error)
      .filter((k) => /^_\d+$/.test(k))
      .map((k) => error[k]);
    let message = "";
    if (withMessage.has(type) && typeof args[0] === "string") message = args[0];
    else if (args.length > 0) message = `${type}(${args.map((a) => util.inspect(a, { depth: 3, breakLength: Infinity })).join(", ")})`;
    return { type, message, stack: String(error.Error?.stack ?? "") };
  }
  if (error instanceof Error) return { type: error.name, message: error.message, stack: String(error.stack ?? "") };
  return { type: "", message: String(error), stack: "" };
}

// Each tracer call in the compiled JavaScript, with its place and the Main.res line it names.
function markers(compiled) {
  const found = [];
  compiled.split("\n").forEach((text, index) => {
    for (const m of text.matchAll(/WorldsTrace\.(?:line|vars|withVars|touched)\((\d+)/g)) {
      found.push({ line: index + 1, column: m.index + 1, source: Number(m[1]) });
    }
  });
  return found;
}

// The line of Main.res that defines each top-level function.
function definitions(source) {
  const lines = new Map();
  source.split("\n").forEach((text, index) => {
    const m = text.match(/^\s*(?:let|and)\s+(?:rec\s+)?([a-z][A-Za-z0-9_]*)\s*(?::[^=]*)?=/);
    if (m && !lines.has(m[1])) lines.set(m[1], index + 1);
  });
  return lines;
}

function frames(stack, compiledFile) {
  const compiled = fs.readFileSync(compiledFile, "utf8");
  const sourceFile = path.join(path.dirname(compiledFile), "Main.res");
  const traced = markers(compiled);
  const defined = fs.existsSync(sourceFile) ? definitions(fs.readFileSync(sourceFile, "utf8")) : new Map();
  const found = [];
  for (const text of stack.split("\n")) {
    const m = text.match(/^\s*at (?:(.*?) \()?(.*):(\d+):(\d+)\)?$/);
    if (!m || path.resolve(m[2]) !== compiledFile) continue;
    const name = (m[1] ?? "").replace(/^Object\.<anonymous>$/, "").replace(/^Object\./, "").replace(/\$\d+$/, "");
    const line = Number(m[3]);
    const column = Number(m[4]);
    let sourceLine = "";
    const before = traced.filter((t) => t.line < line || (t.line === line && t.column < column)).at(-1);
    if (before) sourceLine = before.source;
    else if (defined.has(name)) sourceLine = defined.get(name);
    const previous = found.at(-1);
    if (previous && previous.name === name && previous.line === sourceLine) continue;
    found.push({ name, line: sourceLine });
  }
  return found;
}

process.on("uncaughtException", (error) => {
  const { type, message, stack } = describe(error);
  const shown = error instanceof Error ? stack : util.inspect(error, { depth: 4 });
  if (process.env.INTEROP_CALLS) {
    try {
      const compiledFile = path.resolve(process.argv[1]);
      const found = frames(stack, compiledFile);
      const line = found[0]?.line ?? "";
      const raw = message && message !== type && !message.startsWith(`${type}(`) ? `${type}: ${message}` : message || type;
      const events = [["@error_raised", "runtime", line, type, message === type ? "" : message, "file", "Main.res", "raw", raw]];
      for (const frame of found) events.push(["@error_frame_added", frame.line, "Main.res", frame.name]);
      fs.writeSync(9, events.map((e) => e.map(escape).join("\t") + "\n").join(""));
    } catch {
      // The error still reaches the error output below.
    }
  }
  process.stderr.write(`${shown}\n`);
  process.exit(1);
});
