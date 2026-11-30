#!/bin/bash
# One command to update the app:  bash publish.sh
# Trims every song in the songs folder, commits, and pushes. Safe to run again and again.
# By default the songs folder is the one this folder sits inside ("..").
#   bash publish.sh "/some/other/folder"
set -e
cd "$(dirname "$0")"
SRC="${1:-..}"

# First run only: link this folder to GitHub without needing a fresh clone.
if [ ! -d .git ]; then
  git init -q -b main
  git remote add origin https://github.com/jackofearth/walkup-soundboard.git
  git fetch -q origin
  git reset -q origin/main
fi

node tools/build.mjs "$SRC"

git add -A
if git diff --cached --quiet; then
  echo "Nothing changed, nothing to publish."
  exit 0
fi
git commit -q -m "Update walk-ups $(date +%F)"
git push -q origin main
echo ""
echo "Published. In a minute or two, open the app TWICE on the DJ's phone."
