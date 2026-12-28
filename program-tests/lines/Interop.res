// Sends a call and returns the reply's value.
@module("./InteropHost.js")
external exec: (string, array<string>) => string = "exec"

// Gives a world function the line of the student's code that names it.
// The build makes a name for each one, as in `let l7_move = Interop.at(7, Maze.move)`.
@module("./InteropHost.js") external at: (int, 'a) => 'a = "at"
