open Maze

let greet = name => {
  Console.log("greeting " ++ name)
  "Hello, " ++ name
}

Console.log(greet("Bob"))
move()
["a", "b"]->Array.forEach(Console.log)
Console.error("to the error output")
