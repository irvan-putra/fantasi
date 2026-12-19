#!/bin/sh
# Fails when no tracked file matches the given git pathspecs.
# The checks that take their file list from `git ls-files` would otherwise pass without checking
# anything as soon as a pathspec stops matching: an empty list is an error here, not a pass.
set -e
files=$(git ls-files "$@")
if [ -z "$files" ]; then
  echo "have_files: no tracked files match: $*" >&2
  exit 1
fi
