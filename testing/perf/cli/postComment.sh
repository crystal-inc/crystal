#!/usr/bin/env bash
# Posts a rendered comment to a pull request, or updates the one posted before: the comment of
# github-actions[bot] that carries the marker in the file's first line.
#
#   GH_TOKEN=… REPO=owner/repo PR=123 [HEAD_SHA=…] bash postComment.sh <file.md>
#
# With HEAD_SHA, posts only while the pull request is open at that commit.
set -euo pipefail

FILE=$1
fail() {
  echo "::error title=perf comment not posted::$1"
  exit 1
}

MARKER=$(head -n 1 "$FILE") || fail "could not read $FILE"
case "$MARKER" in
  '<!-- perf-'*' -->') ;;
  *) fail "$FILE does not start with a marker" ;;
esac

if [ -n "${HEAD_SHA:-}" ]; then
  CURRENT=$(gh api "repos/$REPO/pulls/$PR" --jq '"\(.state) \(.head.sha)"') \
    || fail "could not read #$PR (auth, rate limit, or API error)"
  if [ "$CURRENT" != "open $HEAD_SHA" ]; then
    echo "#$PR is closed or has a newer commit; nothing to post."
    exit 0
  fi
fi

# `--jq '.[]'` streams one comment per line so `jq -s` can slurp across pages;
# `--jq '.'` emits one array PER PAGE and yields an id per page. Only this
# repository's own comment: anyone can comment on a public pull request, and a
# copied marker must not redirect the update.
ID=$(gh api "repos/$REPO/issues/$PR/comments" --paginate --jq '.[]' \
  | jq -s -r --arg marker "$MARKER" \
    '[.[] | select(.user.login == "github-actions[bot]" and ((.body // "") | contains($marker)))][0].id // empty') \
  || fail "could not list comments on #$PR (auth, rate limit, or API error)"

# -F, not -f: only `--field` expands `@path` to file contents.
if [ -n "$ID" ]; then
  gh api --silent --method PATCH "repos/$REPO/issues/comments/$ID" -F "body=@$FILE" \
    || fail "could not update comment $ID on #$PR"
else
  gh api --silent --method POST "repos/$REPO/issues/$PR/comments" -F "body=@$FILE" \
    || fail "could not post a new comment on #$PR"
fi
