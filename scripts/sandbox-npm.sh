#!/usr/bin/env bash
# Launch an isolated interactive sandbox running the published npm packages
# (`dsh-breadboard-graph` or `opencode-breadboard`) without touching your daily
# symlinked `~/.dsh/profiles/web` or `~/.config/opencode/opencode.jsonc`.
#
# Usage:
#   bash scripts/sandbox-npm.sh dsh [version|latest] [--port 4177] [--shared-auth] [--reset]
#   bash scripts/sandbox-npm.sh opencode [version|latest] [--port 49477] [--desktop-bin <path>] [--reset]
#   bash scripts/sandbox-npm.sh clean

set -euo pipefail

export PATH="$HOME/.bun/bin:$HOME/.local/bin:$HOME/.opencode/bin:$PATH"

SANDBOX_BASE="${BREADBOARD_SANDBOX_DIR:-/tmp/breadboard-npm-sandbox}"

usage() {
  cat <<'EOF'
Usage:
  bash scripts/sandbox-npm.sh dsh [version] [--port <port>] [--shared-auth] [--reset]
  bash scripts/sandbox-npm.sh opencode [version] [--port <port>] [--desktop-bin <path>] [--reset]
  bash scripts/sandbox-npm.sh clean

Modes:
  dsh           Install dsh-breadboard-graph@<version> (default: latest) in an isolated
                DSH_HOME (/tmp/breadboard-npm-sandbox/dsh) and boot `dsh web` on --port 4177.
                Pass --shared-auth to instead use a separate `web-npm` profile inside your
                existing ~/.dsh (shares LLM keys while keeping your symlinked `web` profile intact).

  opencode      Install opencode-breadboard@<version> (default: latest) in an isolated
                HOME (/tmp/breadboard-npm-sandbox/opencode).
                - If --desktop-bin <path> (or OPENCODE_DESKTOP_BIN, or `opencode-desktop` in PATH)
                  is available, configures a separate sandbox service port (--port 49477) and
                  launches OpenCode Desktop (Rune) directly inside the sandbox HOME so Rune
                  discovers the local-sidecar GUI plugin natively.
                - Otherwise, starts an isolated headless `opencode serve` on --port 49477
                  (note: OpenCode Web in a browser / remote connections do NOT expose Rune
                  desktop GUI plugins or the native Browser tab).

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
DESKTOP_BIN="${OPENCODE_DESKTOP_BIN:-}"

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
    --desktop-bin)
      DESKTOP_BIN="${2:?--desktop-bin requires a path}"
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
    ORIG_HOME="$HOME"

    if [[ -z "$DESKTOP_BIN" ]] && command -v opencode-desktop >/dev/null 2>&1; then
      DESKTOP_BIN="$(command -v opencode-desktop)"
    fi

    if [[ -n "$DESKTOP_BIN" ]]; then
      if [[ ! -e "$DESKTOP_BIN" ]]; then
        echo "Error: desktop binary not found: $DESKTOP_BIN" >&2
        exit 1
      fi
      if [[ ! -x "$DESKTOP_BIN" ]]; then
        echo "Error: desktop binary is not executable: $DESKTOP_BIN (run: chmod +x \"$DESKTOP_BIN\")" >&2
        exit 1
      fi
    fi

    [[ "$RESET" -eq 1 ]] && rm -rf "$OC_HOME"
    mkdir -p "$OC_HOME/.config/opencode" "$OC_HOME/.local/share" "$OC_HOME/.cache" "$OC_HOME/.local/state"

    OC_ENV=(
      HOME="$OC_HOME"
      XDG_CONFIG_HOME="$OC_HOME/.config"
      XDG_DATA_HOME="$OC_HOME/.local/share"
      XDG_CACHE_HOME="$OC_HOME/.cache"
      XDG_STATE_HOME="$OC_HOME/.local/state"
    )
    if [[ -z "${XAUTHORITY:-}" && -f "$ORIG_HOME/.Xauthority" ]]; then
      OC_ENV+=(XAUTHORITY="$ORIG_HOME/.Xauthority")
    fi
    if [[ -z "${CBM_BIN:-}" ]] && command -v codebase-memory-mcp >/dev/null 2>&1; then
      OC_ENV+=(CBM_BIN="$(command -v codebase-memory-mcp)")
    fi

    echo "=== OpenCode sandbox (isolated HOME=${OC_HOME}) ==="
    env "${OC_ENV[@]}" opencode plugin add "$SPEC"

    if [[ -n "$DESKTOP_BIN" ]]; then
      # Configure an isolated service port so the sandbox sidecar doesn't collide with daily port 49374.
      env "${OC_ENV[@]}" opencode service set port "$PORT" >/dev/null 2>&1 || true
      echo ""
      echo "Installed ${SPEC} into ${OC_HOME}/.config/opencode/opencode.json"
      echo "Launching OpenCode Desktop (${DESKTOP_BIN}) in isolated HOME=${OC_HOME} (sidecar port ${PORT})..."
      echo "Your daily ~/.config/opencode is untouched."
      echo ""
      exec env "${OC_ENV[@]}" "$DESKTOP_BIN"
    fi

    echo ""
    echo "Installed ${SPEC} into ${OC_HOME}/.config/opencode/opencode.json"
    echo ""
    echo "NOTE: No OpenCode Desktop (Rune) binary was detected in PATH or OPENCODE_DESKTOP_BIN."
    echo "Starting headless \`opencode serve\` on http://127.0.0.1:${PORT} (good for server/RPC/tool checks)."
    echo ""
    echo "WARNING: Opening http://127.0.0.1:${PORT} in a web browser (OpenCode Web wasm32) or"
    echo "connecting OpenCode Desktop to a remote server URL will NOT show the Breadboard or"
    echo "Browser side-panel entries — Rune only loads desktop GUI plugins from its local sidecar."
    echo ""
    echo "To visually test the Rune Desktop side panel with ${SPEC}, either:"
    echo "  1. Pass your OpenCode Desktop binary:"
    echo "       OPENCODE_DESKTOP_BIN=/path/to/opencode-desktop bun run sandbox:opencode -- ${VERSION}"
    echo "  2. Or temporarily replace the local path in ~/.config/opencode/opencode.jsonc with \"${SPEC}\""
    echo "     and restart OpenCode Desktop."
    echo ""
    exec env "${OC_ENV[@]}" opencode serve --hostname 127.0.0.1 --port "$PORT"
    ;;

  *)
    echo "Unknown mode: $MODE" >&2
    usage
    exit 1
    ;;
esac
