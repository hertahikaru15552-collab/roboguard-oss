#!/usr/bin/env bash
# Linux supplemental check. This test does not supply benchmark or allocation data.
set -euo pipefail
cd "$(dirname "$0")/.."
scratch=$(mktemp -d)
trap 'rm -rf -- "$scratch"' EXIT
export TMPDIR="$scratch"
c++ -std=c++20 -O1 -g -Wall -Wextra -Wpedantic -Werror -ffp-contract=off \
    -fno-omit-frame-pointer -fno-sanitize-recover=all -fsanitize=address,undefined \
    -fno-pie -no-pie -pthread -Icpp/include cpp/src/*.cpp tests/stress.cpp -o "$scratch/stress"
ASAN_OPTIONS=detect_leaks=1 UBSAN_OPTIONS=halt_on_error=1 "$scratch/stress"
