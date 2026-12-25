#!/usr/bin/env bash
# Publishes the packed adapter to npm and attaches the same file to the GitHub release.
# Safe to run again after a run that failed half way.
set -euo pipefail

name=$(node -p 'require("./package.json").name')
version=$(node -p 'require("./package.json").version')
file="$name-$version.tgz"

if [[ "$(npm view "$name@$version" version 2>/dev/null)" == "$version" ]]; then
	echo "$name@$version is already on npm"
	# attach exactly what npm serves, not the package of this run
	npm pack "$name@$version"
elif output=$(npm publish "./$file" 2>&1); then
	echo "$output"
else
	echo "$output"
	# npm can take a while until it shows a version that it has accepted
	grep -q "previously published" <<<"$output"
fi

if gh release view "$GITHUB_REF_NAME" >/dev/null 2>&1; then
	gh release upload "$GITHUB_REF_NAME" "./$file" --clobber
	gh release edit "$GITHUB_REF_NAME" --draft=false
else
	gh release create "$GITHUB_REF_NAME" "./$file" --verify-tag --title "$GITHUB_REF_NAME" --generate-notes
fi
