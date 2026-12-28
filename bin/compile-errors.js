// Sends each error in the compiler's log to the caller, as an @error_raised event on the calls pipe:
//
//   node compile-errors.js <the build's lib/bs/.compiler.log>
//
// `rescript build` writes every error and warning to lib/bs/.compiler.log, as the text it prints.
// The editor extension reads the same file. Each error is a header, the file and place,
// an excerpt of the code, then the message:
//
//     We've found a bug for you!
//     /build/Main.res:4:18-22
//
//     3 │
//     4 │ let total: int = "two"
//
//     This has type: string
//     But it's expected to have type: int
//
// A header of "Syntax error!" gives the kind `syntax`, and "We've found a bug for you!" gives `compile`.
// The parser keeps going after a syntax error, and the errors after the first are often caused
// by it, so only the first syntax error is sent. Warnings are skipped.
const fs = require("fs");
const path = require("path");

const [logFile] = process.argv.slice(2);
const calls = process.env.INTEROP_CALLS;
if (!calls || !fs.existsSync(logFile)) process.exit(0);

const escape = (text) => String(text).replace(/\\/g, "\\\\").replace(/\t/g, "\\t").replace(/\n/g, "\\n").replace(/\r/g, "\\r");

const headers = { "Syntax error!": "syntax", "We've found a bug for you!": "compile" };
const lines = fs.readFileSync(logFile, "utf8").split("\n");
const errors = [];
let current = null;
for (const text of lines) {
  const trimmed = text.trim();
  if (trimmed in headers || /^Warning number \d+/.test(trimmed) || /^#(Start|Done)\(/.test(trimmed)) {
    current = trimmed in headers ? { kind: headers[trimmed], header: trimmed, lines: [] } : null;
    if (current) errors.push(current);
    continue;
  }
  if (current) current.lines.push(text.replace(/^  /, ""));
}

const events = [];
for (const error of errors) {
  const [where, ...rest] = error.lines;
  // The place is line:column-end_column or line:column-end_line:end_column, with columns counted from 1
  // and the end column on the last character, so the end sent is one past it.
  const m = where?.match(/^(.*):(\d+):(\d+)(?:-(?:(\d+):)?(\d+))?$/);
  if (!m) continue;
  const [, file, line, column, endLine, endColumn] = m;
  // The excerpt is the lines that start with a line number and a bar, or with only a bar.
  const message = rest
    .filter((text) => !/^\s*\d*\s*[│┆]/.test(text))
    .join("\n")
    .trim()
    .replace(/\n\s*\n+/g, "\n\n");
  const event = ["@error_raised", error.kind, line, "", message, "file", path.basename(file), "start_column", column];
  if (endColumn !== undefined) {
    event.push("end_line", endLine ?? line, "end_column", Number(endColumn) + 1);
  }
  const raw = [error.header, path.basename(file) + where.slice(file.length), ...rest].join("\n").trim();
  event.push("raw", raw);
  events.push({ kind: error.kind, text: event.map(escape).join("\t") + "\n" });
}

const firstSyntax = events.find((e) => e.kind === "syntax");
const sent = firstSyntax ? [firstSyntax] : events;
if (sent.length > 0) fs.appendFileSync(calls, sent.map((e) => e.text).join(""));
