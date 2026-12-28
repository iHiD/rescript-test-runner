open Maze
exception TooFar(int)

let check = n =>
  if n > 3 {
    throw(TooFar(n))
  }

let walk = steps => {
  for i in 1 to steps {
    move()
    check(i)
  }
}

let divide = (a, b) => a / b

walk(5)
