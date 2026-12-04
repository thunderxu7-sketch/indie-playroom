#!/bin/sh
# Publish the generated static site to the dedicated gh-pages branch of OWNER/REPO.
set -eu
repo=${1:?Usage: sh github-pages.sh OWNER/REPO [--prebuilt]}
case "$repo" in */*) ;; *) echo "Expected OWNER/REPO" >&2; exit 2;; esac
here=$(CDPATH='' cd -- "$(dirname -- "$0")" && pwd)
case "${2:-}" in
  '') python3 "$here/build.py" ;;
  --prebuilt)
    test -s "$here/dist/downloads.json"
    test -s "$here/dist/games.json"
    ;;
  *) echo "Expected --prebuilt or no second argument." >&2; exit 2 ;;
esac
gh api "repos/$repo" --silent
github_git() {
  git -c credential.https://github.com.helper= \
    -c 'credential.https://github.com.helper=!gh auth git-credential' "$@"
}
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
remote="https://github.com/$repo.git"
branch=gh-pages
if github_git ls-remote --exit-code --heads "$remote" "$branch" > /dev/null; then
  github_git clone --quiet --depth=1 --single-branch --branch "$branch" "$remote" "$work/site"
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
  github_git -C "$work/site" push --quiet origin "HEAD:refs/heads/$branch"
fi
if ! gh api "repos/$repo/pages" --silent 2>/dev/null; then
  printf '%s' '{"build_type":"legacy","source":{"branch":"gh-pages","path":"/"}}' | gh api --method POST "repos/$repo/pages" --input - --silent
fi
pages_url=$(gh api "repos/$repo/pages" --jq 'select(.source.branch == "gh-pages" and .source.path == "/") | .html_url')
if [ -z "$pages_url" ]; then
  echo "Pages is configured to publish from another source." >&2
  exit 1
fi
printf '%s\n' "$pages_url"
