// Sends what the program prints to the caller as @stdout_written events on the calls pipe,
// with the line of the print. bin/run-program.sh keeps the pipe open as file descriptor 9.
// Each event is written at once, so it reaches the pipe before the next world call,
// which InteropHost.js writes to the same pipe.
//
// Node's console.log builds its text with util.format, so the text is the same as the
// program would have printed. A print with no line, such as one from %raw code, is sent
// with an empty line.
const fs = require("fs");
const util = require("util");

let line = "";

const escape = (text) => text.replace(/\\/g, "\\\\").replace(/\t/g, "\\t").replace(/\n/g, "\\n").replace(/\r/g, "\\r");

if (process.env.INTEROP_CALLS) {
  const print = (...args) => {
    const text = util.format(...args) + "\n";
    try {
      fs.writeSync(9, ["@stdout_written", line, escape(text)].join("\t") + "\n");
    } catch {
      process.stdout.write(text);
    }
  };
  console.log = print;
  console.info = print;
  console.debug = print;
}

exports.at = (printLine, print) => {
  const before = line;
  line = String(printLine);
  try {
    print();
  } finally {
    line = before;
  }
};
