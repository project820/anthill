#!/bin/sh
# Installs Anthill on this Mac, or brings an installed one to the newest version.
#   curl -fsSL https://raw.githubusercontent.com/project820/anthill/main/install.sh | sh
# It fetches the source, builds it and hands over to bin/aflow-deploy, which starts Anthill now and at login.
# The app goes to ~/.local/share/agentic-flow. Boards that are already there stay. Nothing asks for a password.
set -eu

fail() { printf 'Anthill: %s\n' "$1" >&2; exit 1; }
fits() { [ -n "$1" ] && [ -x "$1" ] && "$1" -e 'const [a,b]=process.versions.node.split(".").map(Number);process.exit(a>22||a===22&&b>=13?0:1)' >/dev/null 2>&1; }

# Everything stands in one function, so that a download that breaks off runs nothing.
main() {
  [ "$(uname -s)" = Darwin ] || fail 'Anthill runs on macOS.'
  # Without the tools of Apple, git only opens a window that offers them.
  xcode-select -p >/dev/null 2>&1 || fail 'Git is missing. Run "xcode-select --install", then try again.'
  node=''
  for one in "${AFLOW_NODE:-}" /opt/homebrew/opt/node@24/bin/node /opt/homebrew/opt/node@22/bin/node "$(command -v node || true)"; do
    if fits "$one"; then node=$one; break; fi
  done
  [ -n "$node" ] || fail 'Node 22.13 or later is missing. Install it from https://nodejs.org or with "brew install node", then try again.'
  PATH="$(dirname "$node"):$PATH"; export PATH
  command -v npm >/dev/null 2>&1 || fail 'npm was not found next to Node. Install Node from https://nodejs.org, then try again.'

  work=$(mktemp -d "${TMPDIR:-/tmp}/anthill-install.XXXXXX")
  trap 'rm -rf "$work"' EXIT
  trap 'exit 1' HUP INT TERM
  printf 'Fetching Anthill\n'
  git clone --quiet --depth 1 "${ANTHILL_REPOSITORY:-https://github.com/project820/anthill.git}" "$work/anthill" || fail 'The source could not be fetched. Check the connection, then try again.'
  cd "$work/anthill"
  printf 'Building\n'
  { npm ci --no-audit --no-fund && npm run build; } >"$work/log" 2>&1 || { tail -20 "$work/log" >&2; fail 'The build failed. Please report it at https://github.com/project820/anthill/issues'; }
  bin/aflow-deploy
  port=$(/usr/bin/plutil -extract EnvironmentVariables.AFLOW_PORT raw "$HOME/Library/LaunchAgents/com.local.agentic-flow.plist" 2>/dev/null) || port=4848
  open "http://127.0.0.1:$port/" 2>/dev/null || true
}

main "$@"
