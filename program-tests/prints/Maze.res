let move = (): unit =>
  ignore(Interop.exec("move", []))

let turnLeft = (): unit =>
  ignore(Interop.exec("turn_left", []))

let turnRight = (): unit =>
  ignore(Interop.exec("turn_right", []))

let canMove = (): bool =>
  Interop.exec("can_move", []) == "true"
