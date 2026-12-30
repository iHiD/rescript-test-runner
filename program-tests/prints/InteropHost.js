const fs = require("fs");

const calls = fs.openSync(process.env.INTEROP_CALLS, "w");
const replies = fs.openSync(process.env.INTEROP_REPLIES, "r");
const byte = Buffer.alloc(1);

// The line of the world function that is running, set by `at`.
let line = 0;

const readReply = () => {
  const bytes = [];
  while (fs.readSync(replies, byte, 0, 1, null) === 1 && byte[0] !== 10) {
    bytes.push(byte[0]);
  }
  return Buffer.from(bytes).toString();
};

const send = (name, callLine, args) => {
  fs.writeSync(calls, [name, callLine, ...args].join("\t") + "\n");

  const reply = readReply();
  const tab = reply.indexOf("\t");
  const status = tab === -1 ? reply : reply.slice(0, tab);
  if (status === "done") process.exit(0);
  if (status !== "ok") process.exit(1);
  return tab === -1 ? "" : reply.slice(tab + 1);
};

exports.exec = (name, args) => {
  const callLine = line;
  line = 0;
  return send(name, callLine, args);
};

exports.at = (callLine, f) => {
  if (typeof f !== "function") return f;
  return function (...args) {
    line = callLine;
    return f.apply(this, args);
  };
};

send("program_started", 0, []);
