#!/usr/bin/env bash

# Synopsis:
# Build the program in a folder once, so bin/run-program.sh can run it any number of times.

# Arguments:
# $1: path to the folder that holds the program: a rescript.json and its ReScript files, with Main.res as the entry module

# Output:
# Nothing if the program compiles.
# Otherwise the compiler's output on the error output, and the compiler's exit code.
# The built program is left in the folder, as build/Main.res.js.

# Example:
# ./bin/build-program.sh path/to/program/folder/

if [ $# != 1 ]; then
    echo "usage: ./bin/build-program.sh path/to/program/folder/" >&2
    exit 1
fi

if [ -n "${INTEROP_CALLS:-}" ]; then
    printf '@launched\tprograms.stdout\tprograms.structured_errors\n' > "${INTEROP_CALLS}"
fi

root_dir=$(realpath "$(dirname "$0")/..")
program_dir=$(realpath "${1%/}") || exit 1
build_dir="${program_dir}/build"
rescript="${root_dir}/node_modules/.bin/rescript"

# The build works on a copy of the code, and leaves the compiled JavaScript next to the copy.
# The compiler looks for its run-time library in the folder's node_modules.
rm -rf "${build_dir}"
mkdir -p "${build_dir}" || exit 1
find "${program_dir}" -maxdepth 1 -type f -exec cp {} "${build_dir}/" \; || exit 1
ln -s "${root_dir}/node_modules" "${build_dir}/node_modules" || exit 1
cd "${build_dir}" || exit 1

build() {
    build_output=$("${rescript}" build 2>&1)
    exit_code=$?
}

# The colours, the build folder's path and the lines that report the build's progress are left out.
print_errors() {
    printf '%s\n' "${build_output}" | sed -E \
        -e $'s/\033\\[[0-9;]*[mGKHF]//g' \
        -e "s|${build_dir}/||g" \
        -e '/^Cleaned |^Parsed |^Compiled |^Incremental build failed|Failed to Compile\. See Errors Above|Could not parse Source Files/d' >&2
}

# bin/compile-errors.js sends each error in the compiler's log to the caller as an @error_raised event.
build
if [ ${exit_code} -ne 0 ]; then
    print_errors
    node "${root_dir}/bin/compile-errors.js" "${build_dir}/lib/bs/.compiler.log"
    exit ${exit_code}
fi

# ReScript gives a function no way to learn the line it was called from.
# A library that needs the line can put preprocess.js in the folder.
# It gets the path of the copy of the code and the path of the rescript
# command, and changes the copy, and the program is built again. The first
# build was of the code as it was written, so its errors are the ones that
# were printed. If the changed copy doesn't compile, the code as it was
# written is built again.
if [ -f "${program_dir}/preprocess.js" ]; then
    node "${program_dir}/preprocess.js" "${build_dir}" "${rescript}" >&2 && build
    if [ ${exit_code} -ne 0 ]; then
        find "${build_dir}" -maxdepth 1 -type f -delete
        find "${program_dir}" -maxdepth 1 -type f -exec cp {} "${build_dir}/" \;
        build
        [ ${exit_code} -ne 0 ] && print_errors
    fi
fi

exit ${exit_code}
