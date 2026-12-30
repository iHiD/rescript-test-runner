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
launched=$'@launched\tprograms.stdout\tprograms.executed_lines\tprograms.stdout_per_line\tprograms.structured_errors\n'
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
prints_dir="$(mktemp -d)"
cp program-tests/prints/* "${prints_dir}"
syntax_dir="$(mktemp -d)"
cp program-tests/syntax-error/* "${syntax_dir}"
crashes_dir="$(mktemp -d)"
cp program-tests/crashes/* "${crashes_dir}"

# Runs the built program in program_dir, answers each call with the next argument (or "ok"
# once they run out), and compares the calls, the output and the exit code.
# The expected output can be a pattern, such as *TooFar*.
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

  if [[ "${calls}" == "${expected_calls}" && "${output}" == ${expected_output} && "${actual_exit_code}" == "${expected_exit_code}" ]]; then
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
  "${launched}"$'program_started\t0\n@line_started\t3\nmove\t3\n@line_started\t4\ncan_move\t4\n@line_started\t5\nturn_left\t5\n@line_started\t10\n@stdout_written\t10\tfinished\\n\n@line_started\t12\n' "" 3 \
  'ok' 'ok' 'ok\ttrue' 'ok'

check "a false reply takes the other branch" \
  "${launched}"$'program_started\t0\n@line_started\t3\nmove\t3\n@line_started\t4\ncan_move\t4\n@line_started\t7\nturn_right\t7\n@line_started\t10\n@stdout_written\t10\tfinished\\n\n@line_started\t12\n' "" 3 \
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
    "${launched}"$'program_started\t0\n@line_started\t10\n@variable_changed\t3\tsteps\t2\n@line_started\t4\n@line_started\t5\nmove\t5\n@line_started\t5\nmove\t5\n@line_started\t7\n@variable_changed\t10\ttotal\t2\n@line_started\t11\ncan_move\t11\n@variable_changed\t11\tfree\tref(true)\n@line_started\t12\n@variable_changed\t12\tfree\tref(false)\n@line_started\t13\n@stdout_written\t13\t2\\n\n' "" 0 \
    'ok' 'ok' 'ok' 'ok\ttrue'
else
  fail "lines and variables are sent as the program runs" "the program didn't build"
fi

# Each print is sent with the line that names it, even when a call has just
# returned into that line, or the print is passed as a value.
# The error output is left as it is.
if bin/build-program.sh "${prints_dir}" > /dev/null 2>&1; then
  program_dir="${prints_dir}"
  check "prints are sent with their lines" \
    "${launched}"$'program_started\t0\n@line_started\t8\n@variable_changed\t3\tname\t"Bob"\n@line_started\t4\n@stdout_written\t4\tgreeting Bob\\n\n@line_started\t5\n@stdout_written\t8\tHello, Bob\\n\n@line_started\t9\nmove\t9\n@line_started\t10\n@stdout_written\t10\ta\\n\n@stdout_written\t10\tb\\n\n@line_started\t11\n' "to the error output" 0 \
    'ok' 'ok'
else
  fail "prints are sent with their lines" "the program didn't build"
fi

name="a compile error names its line and fails the build"
build_output="$(bin/build-program.sh "${broken_dir}" 2>&1)"
build_exit_code=$?
if [[ "${build_exit_code}" != 0 && "${build_output}" == *"Main.res:3:"* ]]; then
  echo "${name}: passed"
else
  fail "${name}" "exit code: ${build_exit_code}" "output: ${build_output}"
fi

# A build that fails sends each error on the calls pipe, after @launched.
# The expected events are a pattern, because the messages are long.
function check_build_events {
  local name="${1}" dir="${2}" expected="${3}" events
  events="$(mktemp)"
  INTEROP_CALLS="${events}" bin/build-program.sh "${dir}" > /dev/null 2>&1
  if [[ "$(cat "${events}")" == "${launched%$'\n'}"$'\n'${expected} ]]; then
    echo "${name}: passed"
  else
    fail "${name}" "events: $(printf '%q' "$(cat "${events}")")"
  fi
}

check_build_events "a compile error is sent as an event" "${broken_dir}" \
  $'@error_raised\tcompile\t3\t\tThis has type: string*But it\'s expected to have type: int*\tfile\tMain.res\tstart_column\t18\tend_line\t3\tend_column\t23\traw\tWe\'ve found a bug for you!*Main.res:3:18-22*'

check_build_events "only the first syntax error is sent" "${syntax_dir}" \
  $'@error_raised\tsyntax\t1\t\tDid you forget a `]` here?\tfile\tMain.res\tstart_column\t*\traw\tSyntax error!*'

# A program that throws sends the exception and its frames in Main.res, innermost first.
# The tracer's calls give each frame its line.
if bin/build-program.sh "${crashes_dir}" > /dev/null 2>&1; then
  program_dir="${crashes_dir}"
  check "an exception is sent with its frames" \
    "${launched}"$'program_started\t0\n@line_started\t18\n@variable_changed\t9\tsteps\t5\n@line_started\t10\n'"$(for i in 1 2 3 4; do printf '@variable_changed\t10\ti\t%s\n@line_started\t11\nmove\t11\n@line_started\t12\n@variable_changed\t4\tn\t%s\n@line_started\t5\n' $i $i; done)"$'\n@line_started\t6\n@error_raised\truntime\t6\tTooFar\tTooFar(4)\tfile\tMain.res\traw\tTooFar(4)\n@error_frame_added\t6\tMain.res\tcheck\n@error_frame_added\t12\tMain.res\twalk\n@error_frame_added\t18\tMain.res\t\n' "*TooFar*" 1
else
  fail "an exception is sent with its frames" "the program didn't build"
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
