// The tracer calls that bin/trace-lines.js adds to the build's copy of Main.res.
@module("./WorldsTrace.js") external line: int => unit = "line"
@module("./WorldsTrace.js") external vars: (int, {..}) => unit = "vars"
@module("./WorldsTrace.js") external withVars: (int, 'a, 'a => {..}) => 'a = "withVars"
@module("./WorldsTrace.js") external touched: (int, {..}) => unit = "touched"
