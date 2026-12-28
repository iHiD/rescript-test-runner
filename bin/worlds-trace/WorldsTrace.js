// Sends the program's lines and variables to the caller, as events on the calls pipe.
// bin/run-program.sh keeps the pipe open as file descriptor 9. Each event is written at once,
// so it reaches the pipe before the next world call, which InteropHost.js writes to the same pipe.
const fs = require("fs");
const util = require("util");

const out = process.env.INTEROP_CALLS ? 9 : null;
const lineLimit = 10000;
let lines = 0;
let stopped = out === null;

// The text last sent for each name, so a call that may have changed a variable
// only reports it when it did.
const lastSent = new Map();

const escape = (text) => text.replace(/\\/g, "\\\\").replace(/\t/g, "\\t").replace(/\n/g, "\\n").replace(/\r/g, "\\r");

function send(fields) {
  try {
    fs.writeSync(out, fields.map((f) => escape(String(f))).join("\t") + "\n");
  } catch {
    stopped = true;
  }
}

const isIdentifier = (key) => /^[A-Za-z_$][A-Za-z0-9_$]*$/.test(key);

// Shows a value as ReScript code would write it, from the form it has in JavaScript.
// Some forms are shared: `Some(x)` is `x`, `None` and `()` are `undefined`, a tuple is an array,
// and a constructor with no arguments is its name as a string.
function format(value, depth = 0) {
  if (value === undefined) return "None";
  if (value === null) return "null";
  switch (typeof value) {
    case "string":
      return JSON.stringify(value);
    case "number":
    case "boolean":
      return String(value);
    case "bigint":
      return `${value}n`;
    case "function":
      return "<function>";
    case "symbol":
      return value.toString();
  }
  if (depth > 4) return "…";
  const inner = (v) => format(v, depth + 1);
  const many = (items) => {
    const shown = items.slice(0, 50).map(inner);
    if (items.length > 50) shown.push("…");
    return shown.join(", ");
  };
  if (Array.isArray(value)) return `[${many(value)}]`;
  if (value instanceof Error) return `${value.name}(${JSON.stringify(value.message)})`;
  const proto = Object.getPrototypeOf(value);
  if (proto !== Object.prototype && proto !== null) return util.inspect(value, { depth: 2, breakLength: Infinity });

  const keys = Object.keys(value);
  if (keys.length === 1 && keys[0] === "BS_PRIVATE_NESTED_SOME_NONE") return "Some(None)";
  if (keys.length === 1 && keys[0] === "contents") return `ref(${inner(value.contents)})`;
  if (keys.length === 2 && "hd" in value && "tl" in value) {
    const items = [];
    for (let cell = value; cell && typeof cell === "object" && "hd" in cell && items.length <= 50; cell = cell.tl) {
      items.push(cell.hd);
    }
    return `list{${many(items)}}`;
  }
  const constructor = "RE_EXN_ID" in value ? String(value.RE_EXN_ID).replace(/^Main\./, "") : "TAG" in value ? String(value.TAG) : null;
  const fields = keys.filter((k) => k !== "TAG" && k !== "RE_EXN_ID" && k !== "Error");
  if (constructor !== null) {
    if (fields.length === 0) return constructor;
    if (fields.every((k) => /^_\d+$/.test(k))) return `${constructor}(${many(fields.map((k) => value[k]))})`;
    return `${constructor}({${fields.map((k) => `${k}: ${inner(value[k])}`).join(", ")}})`;
  }
  return `{${keys.map((k) => `${isIdentifier(k) ? k : JSON.stringify(k)}: ${inner(value[k])}`).join(", ")}}`;
}

function report(line, values, onlyChanged) {
  if (stopped) return;
  for (const [name, value] of Object.entries(values)) {
    if (typeof value === "function") continue;
    const text = format(value);
    if (onlyChanged && lastSent.get(name) === text) continue;
    lastSent.set(name, text);
    send(["@variable_changed", line, name, text]);
  }
}

exports.line = (line) => {
  if (stopped) return;
  if (lines === lineLimit) {
    send(["@lines_stopped", line]);
    stopped = true;
    return;
  }
  lines++;
  send(["@line_started", line]);
};

exports.vars = (line, values) => report(line, values, false);

exports.touched = (line, values) => report(line, values, true);

exports.withVars = (line, value, names) => {
  if (!stopped) report(line, names(value), false);
  return value;
};
