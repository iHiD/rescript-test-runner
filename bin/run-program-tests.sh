#!/usr/bin/env bash

# Synopsis:
# Test bin/build-program.sh and bin/run-program.sh with the programs in
# program-tests, and a stand-in for the caller on the other end of the two
# named pipes.

# Output:
# One line per test, and the differences for each test that fails.

# Example:
# ./bin/run-program-tests.sh

set -uo pipefail

# bin/run-program.sh sends this line before the program starts.
launched=$'@launched\tprograms.stdout\tprograms.executed_lines\n'
exit_code=0

function fail {
  echo "${1}: failed"
  shift
  printf '%s\n' "$@"
  exit_code=1
}

# Each program is built in a copy of its folder, so the tests write nothing
# outside the temporary directory.
maze_dir="$(mktemp -d)"
cp program-tests/maze/* "${maze_dir}"
broken_dir="$(mktemp -d)"
cp program-tests/does-not-compile/* "${broken_dir}"
lines_dir="$(mktemp -d)"
cp program-tests/lines/* "${lines_dir}"

# Runs the built program in program_dir, answers each call with the next argument (or "ok"
# once they run out), and compares the calls, the output and the exit code.
function check {
  local name="${1}" expected_calls="${2}" expected_output="${3}" expected_exit_code="${4}"
  shift 4
  local work_dir line calls="" output actual_exit_code
  work_dir="$(mktemp -d)"
  mkfifo "${work_dir}/calls" "${work_dir}/replies"

  INTEROP_CALLS="${work_dir}/calls" INTEROP_REPLIES="${work_dir}/replies" \
    bin/run-program.sh "${program_dir}" > "${work_dir}/output" 2>&1 &
  local pid=$!

  exec 3< "${work_dir}/calls" 4> "${work_dir}/replies"
  while IFS= read -r line <&3; do
    calls+="${line}"$'\n'
    [[ "${line}" == @* ]] && continue
    printf '%b\n' "${1:-ok}" >&4
    shift || true
  done
  exec 3<&- 4>&-

  wait "${pid}"
  actual_exit_code=$?
  output="$(cat "${work_dir}/output")"

  if [[ "${calls}" == "${expected_calls}" && "${output}" == "${expected_output}" && "${actual_exit_code}" == "${expected_exit_code}" ]]; then
    echo "${name}: passed"
  else
    fail "${name}" \
      "calls: expected $(printf '%q' "${expected_calls}"), got $(printf '%q' "${calls}")" \
      "output: expected $(printf '%q' "${expected_output}"), got $(printf '%q' "${output}")" \
      "exit code: expected ${expected_exit_code}, got ${actual_exit_code}"
  fi
}

name="a program builds with no output"
build_output="$(bin/build-program.sh "${maze_dir}" 2>&1)"
build_exit_code=$?
if [[ "${build_exit_code}" == 0 && -z "${build_output}" && -f "${maze_dir}/build/Main.res.js" ]]; then
  echo "${name}: passed"
else
  fail "${name}" "exit code: ${build_exit_code}" "output: ${build_output}"
fi

# The runs below would fail if they built the program again.
rm "${maze_dir}/Main.res"
program_dir="${maze_dir}"

check "calls carry their lines and replies reach the program" \
  "${launched}"$'program_started\t0\n@line_started\t3\nmove\t3\n@line_started\t4\ncan_move\t4\n@line_started\t5\nturn_left\t5\n@line_started\t10\n@line_started\t12\n' "finished" 3 \
  'ok' 'ok' 'ok\ttrue' 'ok'

check "a false reply takes the other branch" \
  "${launched}"$'program_started\t0\n@line_started\t3\nmove\t3\n@line_started\t4\ncan_move\t4\n@line_started\t7\nturn_right\t7\n@line_started\t10\n@line_started\t12\n' "finished" 3 \
  'ok' 'ok' 'ok\tfalse' 'ok'

check "an error reply stops the program with exit code 1" \
  "${launched}"$'program_started\t0\n@line_started\t3\nmove\t3\n' "" 1 \
  'ok' 'error\tYou walked into a wall'

check "a done reply stops the program with exit code 0" \
  "${launched}"$'program_started\t0\n@line_started\t3\nmove\t3\n' "" 0 \
  'ok' 'done'

# Each line is sent as it starts, and each variable once it has its value.
# A variable set from a call is sent after the called function's lines.
if bin/build-program.sh "${lines_dir}" > /dev/null 2>&1; then
  program_dir="${lines_dir}"
  check "lines and variables are sent as the program runs" \
    "${launched}"$'program_started\t0\n@line_started\t10\n@variable_changed\t3\tsteps\t2\n@line_started\t4\n@line_started\t5\nmove\t5\n@line_started\t5\nmove\t5\n@line_started\t7\n@variable_changed\t10\ttotal\t2\n@line_started\t11\ncan_move\t11\n@variable_changed\t11\tfree\tref(true)\n@line_started\t12\n@variable_changed\t12\tfree\tref(false)\n@line_started\t13\n' "2" 0 \
    'ok' 'ok' 'ok' 'ok\ttrue'
else
  fail "lines and variables are sent as the program runs" "the program didn't build"
fi

name="a compile error names its line and fails the build"
build_output="$(bin/build-program.sh "${broken_dir}" 2>&1)"
build_exit_code=$?
if [[ "${build_exit_code}" != 0 && "${build_output}" == *"Main.res:3:"* ]]; then
  echo "${name}: passed"
else
  fail "${name}" "exit code: ${build_exit_code}" "output: ${build_output}"
fi

name="a program that wasn't built doesn't run"
run_output="$(bin/run-program.sh "${broken_dir}" 2>&1)"
run_exit_code=$?
if [[ "${run_exit_code}" == 1 && "${run_output}" == *"Run bin/build-program.sh first"* ]]; then
  echo "${name}: passed"
else
  fail "${name}" "exit code: ${run_exit_code}" "output: ${run_output}"
fi

exit ${exit_code}
