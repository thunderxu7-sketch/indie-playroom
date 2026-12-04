#!/bin/sh
# Publish the generated static site to the dedicated gh-pages branch of OWNER/REPO.
set -eu
repo=${1:?Usage: sh github-pages.sh OWNER/REPO}
case "$repo" in */*) ;; *) echo "Expected OWNER/REPO" >&2; exit 2;; esac
here=$(CDPATH='' cd -- "$(dirname -- "$0")" && pwd)
python3 "$here/build.py"
gh api "repos/$repo" --silent
gh auth setup-git
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
remote="https://github.com/$repo.git"
branch=gh-pages
if git ls-remote --exit-code --heads "$remote" "$branch" > /dev/null; then
  git clone --quiet --depth=1 --single-branch --branch "$branch" "$remote" "$work/site"
  if [ ! -f "$work/site/downloads.json" ] || [ ! -f "$work/site/games.json" ]; then
    echo "The existing gh-pages branch does not contain this playroom. Choose a dedicated repository." >&2
    exit 2
  fi
else
  git init --quiet -b "$branch" "$work/site"
  git -C "$work/site" remote add origin "$remote"
fi
rsync -a --delete --exclude=.git/ "$here/dist/" "$work/site/"
git -C "$work/site" add -A
if ! git -C "$work/site" diff --cached --quiet; then
  git -C "$work/site" commit -qm "Publish the eight-game playroom"
  git -C "$work/site" push --quiet origin "HEAD:refs/heads/$branch"
fi
if gh api "repos/$repo/pages" --silent 2>/dev/null; then
  method=PUT
else
  method=POST
fi
printf '%s' '{"build_type":"legacy","source":{"branch":"gh-pages","path":"/"}}' | gh api --method "$method" "repos/$repo/pages" --input - --silent
gh api "repos/$repo/pages" --jq .html_url
