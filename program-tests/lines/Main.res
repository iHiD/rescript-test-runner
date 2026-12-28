open Maze

let walk = steps => {
  for _ in 1 to steps {
    move()
  }
  steps
}

let total = walk(2)
let free = ref(canMove())
free := false
Console.log(total)
