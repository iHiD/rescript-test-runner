open Maze

move()
if canMove() {
  turnLeft()
} else {
  turnRight()
}

Console.log("finished")
@module("process") external exit: int => unit = "exit"
exit(3)
