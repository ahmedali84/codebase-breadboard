#!/usr/bin/env bash
# Launch an isolated interactive sandbox running the published npm packages
# (`dsh-breadboard-graph` or `opencode-breadboard`) without touching your daily
# symlinked `~/.dsh/profiles/web` or `~/.config/opencode/opencode.jsonc`.
#
# Usage:
#   bash scripts/sandbox-npm.sh dsh [version|latest] [--port 4177] [--shared-auth] [--reset]
#   bash scripts/sandbox-npm.sh opencode [version|latest] [--port 49477] [--reset]
#   bash scripts/sandbox-npm.sh clean

set -euo pipefail

export PATH="$HOME/.bun/bin:$HOME/.local/bin:$HOME/.opencode/bin:$PATH"

SANDBOX_BASE="${BREADBOARD_SANDBOX_DIR:-/tmp/breadboard-npm-sandbox}"

usage() {
  cat <<'EOF'
Usage:
  bash scripts/sandbox-npm.sh dsh [version] [--port <port>] [--shared-auth] [--reset]
  bash scripts/sandbox-npm.sh opencode [version] [--port <port>] [--reset]
  bash scripts/sandbox-npm.sh clean

Modes:
  dsh           Install dsh-breadboard-graph@<version> (default: latest) in an isolated
                DSH_HOME (/tmp/breadboard-npm-sandbox/dsh) and boot `dsh web` on --port 4177.
                Pass --shared-auth to instead use a separate `web-npm` profile inside your
                existing ~/.dsh (shares LLM keys while keeping your symlinked `web` profile intact).

  opencode      Install opencode-breadboard@<version> (default: latest) in an isolated
                HOME (/tmp/breadboard-npm-sandbox/opencode) and start an isolated OpenCode
                server on --port 49477 (so your daily service on 49374 stays untouched).

  clean         Delete /tmp/breadboard-npm-sandbox.
EOF
}

if [[ $# -lt 1 ]]; then
  usage
  exit 1
fi

MODE="$1"
shift

if [[ "$MODE" == "-h" || "$MODE" == "--help" ]]; then
  usage
  exit 0
fi

if [[ "$MODE" == "clean" ]]; then
  rm -rf "$SANDBOX_BASE"
  echo "Removed $SANDBOX_BASE"
  exit 0
fi

VERSION="latest"
PORT=""
RESET=0
SHARED_AUTH=0

if [[ $# -gt 0 && "$1" != --* ]]; then
  VERSION="${1#v}"
  shift
fi

while [[ $# -gt 0 ]]; do
  case "$1" in
    --port)
      PORT="${2:?--port requires a value}"
      shift 2
      ;;
    --reset)
      RESET=1
      shift
      ;;
    --shared-auth)
      SHARED_AUTH=1
      shift
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    *)
      echo "Unknown option: $1" >&2
      usage
      exit 1
      ;;
  esac
done

case "$MODE" in
  dsh)
    command -v dsh >/dev/null 2>&1 || { echo "Error: dsh not found in PATH" >&2; exit 1; }
    PORT="${PORT:-4177}"
    SPEC="dsh-breadboard-graph@${VERSION}"

    if [[ "$SHARED_AUTH" -eq 1 ]]; then
      echo "=== DSH sandbox (shared ~/.dsh auth, isolated profile: web-npm) ==="
      if [[ "$RESET" -eq 1 ]]; then
        dsh --profile web-npm --from-default-profile web --dump-config >/dev/null
      fi
      dsh plugin --profile web-npm add "$SPEC"
      echo "Booting DSH profile 'web-npm' on port ${PORT} (your 'web' profile is untouched)..."
      exec dsh --profile web-npm --port "$PORT"
    else
      DSH_DIR="$SANDBOX_BASE/dsh"
      [[ "$RESET" -eq 1 ]] && rm -rf "$DSH_DIR"
      mkdir -p "$DSH_DIR"
      echo "=== DSH sandbox (isolated DSH_HOME=${DSH_DIR}) ==="
      DSH_HOME="$DSH_DIR" dsh plugin --profile web add "$SPEC"
      echo "Booting isolated DSH web on port ${PORT} (your ~/.dsh is untouched)..."
      exec env DSH_HOME="$DSH_DIR" dsh --profile web --port "$PORT"
    fi
    ;;

  opencode)
    command -v opencode >/dev/null 2>&1 || { echo "Error: opencode not found in PATH" >&2; exit 1; }
    PORT="${PORT:-49477}"
    SPEC="opencode-breadboard@${VERSION}"
    OC_HOME="$SANDBOX_BASE/opencode"

    [[ "$RESET" -eq 1 ]] && rm -rf "$OC_HOME"
    mkdir -p "$OC_HOME/.config/opencode" "$OC_HOME/.local/share" "$OC_HOME/.cache" "$OC_HOME/.local/state"

    echo "=== OpenCode sandbox (isolated HOME=${OC_HOME}) ==="
    env \
      HOME="$OC_HOME" \
      XDG_CONFIG_HOME="$OC_HOME/.config" \
      XDG_DATA_HOME="$OC_HOME/.local/share" \
      XDG_CACHE_HOME="$OC_HOME/.cache" \
      XDG_STATE_HOME="$OC_HOME/.local/state" \
      opencode plugin add "$SPEC"

    echo ""
    echo "Installed ${SPEC} into ${OC_HOME}/.config/opencode/opencode.json"
    echo "Starting isolated OpenCode server on http://127.0.0.1:${PORT} (your daily ~/.config/opencode is untouched)."
    echo "Connect OpenCode Desktop to http://127.0.0.1:${PORT} (or launch OpenCode Desktop with HOME=${OC_HOME})."
    echo ""
    exec env \
      HOME="$OC_HOME" \
      XDG_CONFIG_HOME="$OC_HOME/.config" \
      XDG_DATA_HOME="$OC_HOME/.local/share" \
      XDG_CACHE_HOME="$OC_HOME/.cache" \
      XDG_STATE_HOME="$OC_HOME/.local/state" \
      opencode serve --hostname 127.0.0.1 --port "$PORT"
    ;;

  *)
    echo "Unknown mode: $MODE" >&2
    usage
    exit 1
    ;;
esac
