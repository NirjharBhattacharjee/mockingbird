#!/usr/bin/env bash
# Sets up mockingbird in one go on macOS or Linux (Windows: install.ps1): the tools (Bun,
# whisper-cpp, ffmpeg), the code and the speech models. Safe to run again: anything already done
# is skipped, and an existing install is updated to the latest release.
#
#   curl -fsSL https://github.com/NirjharBhattacharjee/mockingbird/releases/latest/download/install.sh | bash
#
# That URL is this file as attached to the latest release, so a change merged
# to main reaches users only when it's released.
# Or from a clone: ./scripts/install.sh
# MOCKINGBIRD_DIR   where to clone the code (default ~/mockingbird; ignored inside a clone)
# MOCKINGBIRD_HOME  where models/ goes (default ~/.mockingbird), kept by the command
# MOCKINGBIRD_CHANNEL  "beta" to also install prereleases (tags like v1.2.0-rc.1); "staging" for
#                      the head of the staging branch, the build being tried before it reaches
#                      main; anything else installs releases only

# Everything is inside main, so a download cut short by curl runs nothing.
main() {
  set -euo pipefail
  # Background steps ignore Ctrl-C: stop them, parents first (#874); with no pgrep, the whole group.
  reap() { local p kids; kids="$(pgrep -P "$1")" || :; kill "$1" 2>/dev/null || :; for p in $kids; do reap "$p"; done; }
  stop() { trap "" INT TERM; if command -v pgrep >/dev/null; then for p in $(pgrep -P $$); do reap "$p"; done; else kill 0; fi; exit 130; }
  trap stop INT
  sq() { printf "'%s'" "$(printf %s "$1" | sed "s/'/'\\\\''/g")"; }
  # sq makes one /bin/sh word. A plain update reads the command's home back as text, never running it.
  local keep='[ -n "${MOCKINGBIRD_HOME:-}" ] || export MOCKINGBIRD_HOME=' old="$HOME/.local/bin/mockingbird"
  local repo_url="https://github.com/NirjharBhattacharjee/mockingbird.git"
  fail() { printf '\n\033[1;31merror:\033[0m %s\n' "$1" >&2 && exit 1; }
  if [ -z "${MOCKINGBIRD_HOME:-}" ] && [ -f "$old" ]; then
    export MOCKINGBIRD_HOME="$(sed -n "s/^.*|| export MOCKINGBIRD_HOME='\(.*\)'\$/\1/p" "$old" | sed "s/'\\\\''/'/g")"
    [ -z "$MOCKINGBIRD_HOME" ] || [ -d "$MOCKINGBIRD_HOME" ] ||
      fail "$MOCKINGBIRD_HOME, where mockingbird was installed, isn't there. Plug its drive in, or set MOCKINGBIRD_HOME to another folder, then run this again."
  fi

  # The Go command's release asset for this system: mockingbird-<os>-<arch>.
  local os arch
  case "$(uname -s)" in
    Darwin) os=darwin ;;
    Linux) os=linux ;;
    *) fail "mockingbird runs on macOS, Linux and Windows (install.ps1), not $(uname -s)." ;;
  esac
  case "$(uname -m)" in
    arm64 | aarch64) arch=arm64 ;;
    x86_64 | amd64) arch=x64 ;;
    *) fail "mockingbird needs a 64-bit Intel/AMD or ARM processor, not $(uname -m)." ;;
  esac
  sha256_check() { if command -v sha256sum >/dev/null 2>&1; then sha256sum -c - >/dev/null; else shasum -a 256 -c - >/dev/null; fi; }
  bun_ok() { case "$(bun --version 2>/dev/null)" in "" | 0.* | 1.[0-3].*) return 1 ;; esac; } # bun.lock needs 1.4 (#856)

  # Linux has no Homebrew to lean on: git and ffmpeg come from the system's package manager, Bun
  # from its own release (below), and whisper-server from `models pull`.
  if [ "$os" = linux ]; then
    local need=() tool
    for tool in git ffmpeg unzip curl; do
      command -v "$tool" >/dev/null 2>&1 || need+=("$tool")
    done
    [ ${#need[@]} -eq 0 ] ||
      fail "mockingbird needs ${need[*]}. Install them with your package manager (e.g. \`sudo apt install ${need[*]}\`), then run this again."
  fi
  local brew_bin=/opt/homebrew/bin/brew
  [ "$arch" = x64 ] && brew_bin=/usr/local/bin/brew
  if [ "$os" = darwin ]; then
    # Homebrew's own installer, after asking. Its prompts read the keyboard: under `curl | bash` this
    # script is on stdin. With no terminal to ask on, the error below stands.
    install_brew() {
      (: </dev/tty) 2>/dev/null || return 0
      id -Gn | grep -qw admin ||
        fail "Homebrew needs an administrator account, and $(id -un) isn't one. Ask an administrator to install it (https://brew.sh), then run this again."
      printf "mockingbird needs Homebrew, which isn't installed.\n"
      printf "Install it now? It asks for your Mac password, and on a new Mac it also\n"
      printf "installs Apple's command line tools (about 5-15 minutes). [Y/n] "
      local answer
      read -r answer </dev/tty || answer=n
      case "$answer" in [nN]*) return 0 ;; esac
      # Downloaded first: a failed download would hand bash an empty script, which "succeeds".
      local brew_script
      brew_script="$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh)" ||
        fail "Couldn't download Homebrew's installer. Check the connection, then run this again."
      /bin/bash -c "$brew_script" </dev/tty ||
        fail "Homebrew's installer stopped; its output is above. Run this again to retry."
      # Homebrew ends by asking the user to add this to .zprofile, in ZDOTDIR if zsh has one.
      if [ "$(basename "${SHELL:-}")" = zsh ]; then
        local zprofile
        zprofile="$(zsh -c 'printf %s "${ZDOTDIR:-$HOME}"' 2>/dev/null)/.zprofile" || zprofile="$HOME/.zprofile"
        grep -qF 'brew shellenv' "$zprofile" 2>/dev/null ||
          printf '\n# Added by the mockingbird installer\neval "$(%s shellenv)"\n' "$brew_bin" >>"$zprofile"
      fi
    }
    if ! command -v brew >/dev/null 2>&1 && [ ! -x "$brew_bin" ]; then
      install_brew
    fi
    # Homebrew's installer leaves the PATH to the user, so this shell may not have it yet.
    if ! command -v brew >/dev/null 2>&1 && [ -x "$brew_bin" ]; then
      eval "$("$brew_bin" shellenv)"
    fi
    command -v brew >/dev/null 2>&1 || fail "Homebrew is needed first: see https://brew.sh, then run this again."
    ! command -v bun >/dev/null 2>&1 || bun_ok ||
      fail "mockingbird needs Bun 1.4.0 or newer, and $(command -v bun) is older, or doesn't run. Update it (\`bun upgrade\`, or \`brew upgrade bun\` if Homebrew installed it), then run this again."
  fi

  # Steps run side by side, so each prints to a log of its own, whose end is shown if it fails.
  # A relative home would move with every folder a step or the command runs in.
  if [ -n "${MOCKINGBIRD_HOME:-}" ]; then
    mkdir -p "$MOCKINGBIRD_HOME"
    MOCKINGBIRD_HOME="$(CDPATH= cd "$MOCKINGBIRD_HOME" && pwd)"
  fi
  local mb_home="${MOCKINGBIRD_HOME:-$HOME/.mockingbird}"
  local log_dir="$mb_home/logs"
  mkdir -p "$log_dir"
  # `models pull` keeps its download progress here, one line, while it runs.
  local progress="$log_dir/install-progress"
  rm -f "$log_dir"/install-*.log "$progress"
  local STEP
  quietly() { "$@" >>"$log_dir/install-$STEP.log" 2>&1 </dev/null; }
  done_() { printf '    \033[1;32m✓\033[0m %s\n' "$1"; }
  report() {
    local name
    for name in "$@"; do
      printf '\n\033[1;31merror:\033[0m %s failed. The end of %s:\n\n' "$name" "$log_dir/install-$name.log" >&2
      tail -n 20 "$log_dir/install-$name.log" >&2
    done
    exit 1
  }

  # Waits for every background step, showing the download progress or a clock. All finish before any
  # failure is reported, so nothing is left writing behind a retry. Arguments are name/pid pairs.
  await() {
    local start=$SECONDS line
    if [ -t 1 ]; then
      while [ -n "$(jobs -r)" ]; do
        line="$(cat "$progress" 2>/dev/null)" || line=""
        if [ -n "$line" ]; then
          printf '\r\033[K    %s' "$line"
        else
          printf '\r\033[K    %s… %dm%02ds ' "$WORKING" $(((SECONDS - start) / 60)) $(((SECONDS - start) % 60))
        fi
        sleep 1
      done
      printf '\r\033[K'
    fi
    local failed=()
    while [ $# -gt 0 ]; do
      wait "$2" || failed+=("$1")
      shift 2
    done
    [ ${#failed[@]} -eq 0 ] || report "${failed[@]}"
  }

  # Moves a clone to the newest release tag, or to the latest main while there are no releases yet.
  to_latest() {
    local d="$1" t tag=""
    # Only tags on main: a tag pushed on a branch was never released or checked. One with a "-" is a
    # prerelease, skipped unless asked for; versionsort.suffix sorts v1.2.0-rc.1 below v1.2.0, so
    # beta moves on to the release once it's out.
    for t in $(git -C "$d" -c versionsort.suffix=- tag --list 'v*.*.*' --sort=-v:refname); do
      case "$t" in *-*) [ "${MOCKINGBIRD_CHANNEL:-}" = beta ] || continue ;; esac
      if git -C "$d" merge-base --is-ancestor "$t^{commit}" origin/main 2>/dev/null; then
        tag="$t"
        break
      fi
    done
    # Staging's command is built per push (release.yml): get_cli finds it by its tag, staging-<sha>.
    [ "${MOCKINGBIRD_CHANNEL:-}" != staging ] || tag=origin/staging
    if [ -n "$tag" ]; then
      git -C "$d" -c advice.detachedHead=false checkout --quiet "$tag"
    else
      git -C "$d" checkout --quiet main && git -C "$d" merge --quiet --ff-only origin/main
    fi
  }
  # Runs a checkout to its end, in a process group Ctrl-C doesn't reach, then stops if it was
  # pressed: git answers Ctrl-C itself, and half a checkout looks like the user's edits (#1045).
  whole() {
    local late="" pid code
    trap 'late=1' INT
    set -m; "$@" & pid=$!; set +m
    while code=0; wait "$pid" || code=$?; kill -0 "$pid" 2>/dev/null; do :; done
    trap stop INT
    [ -z "$late" ] || stop
    return "$code"
  }
  version() { git -C "$1" describe --tags --always 2>/dev/null || echo unknown; }

  # The Go command for the release a clone is on, from that release's assets and checked against its
  # checksums.txt. A clone that isn't on a release tag builds it instead, if Go is installed.
  get_cli() {
    local d="$1" out="$2" tag tmp
    local asset="mockingbird-$os-$arch"
    tag="$(git -C "$d" describe --tags --exact-match 2>/dev/null)" || tag=""
    if [ -n "$tag" ]; then
      local url="https://github.com/NirjharBhattacharjee/mockingbird/releases/download/$tag"
      tmp="$(mktemp -d)"
      if curl -fsL -o "$tmp/$asset" "$url/$asset" &&
        curl -fsL -o "$tmp/checksums.txt" "$url/checksums.txt" &&
        (cd "$tmp" && grep " $asset\$" checksums.txt | sha256_check); then
        chmod +x "$tmp/$asset"
        mv "$tmp/$asset" "$out"
      fi
      rm -rf "$tmp"
      [ -x "$out" ] && return 0
    fi
    command -v go >/dev/null 2>&1 && [ -d "$d/apps/cli" ] && (cd "$d/apps/cli" && go build -o "$out" .)
  }

  # Whatever of Bun, whisper-cpp and ffmpeg is missing, in one brew call. Homebrew checks each
  # download's sha256, and a tool already on the PATH (say, bun from bun.sh) is used as it is.
  tools() {
    if [ "$os" = linux ]; then
      linux_bun
      return
    fi
    local missing=() formula
    for formula in bun whisper-cpp ffmpeg; do
      command -v "$formula" >/dev/null 2>&1 || brew list --formula "$formula" >/dev/null 2>&1 || missing+=("$formula")
    done
    [ ${#missing[@]} -eq 0 ] || quietly brew install "${missing[@]}"
  }

  # Bun on Linux: its own release, pinned and checked, into ~/.mockingbird/bin.
  # One on the PATH is used instead, unless it's too old.
  local bun_version=1.4.2
  local bun_dir="$mb_home/bin/bun-$bun_version"
  linux_bun() {
    bun_ok && return
    [ -x "$bun_dir/bun" ] && return
    # Bun's Linux builds need glibc; on musl (Alpine) the download wouldn't run.
    # ldd exits 1 on musl after printing its banner, so its status is ignored.
    if { ldd --version 2>&1 || true; } | grep -qi musl; then
      echo "Bun's Linux build needs glibc, and this system uses musl. Install a Bun 1.4 or newer that runs here (or glibc), put it on the PATH, and run this again." >&2
      return 1
    fi
    local zip="bun-linux-x64.zip" sum="36368faef7527875d5ffa52e53cd48021741f2a83eb6208a8dd64068d422a913"
    if [ "$arch" = arm64 ]; then
      zip="bun-linux-aarch64.zip" sum="54328bbc2d9c8e0c9f892c544d66c57a83b84139e34909e5ee81758f1ac8fda7"
    fi
    local tmp
    tmp="$(mktemp -d)"
    curl -fsSL -o "$tmp/$zip" "https://github.com/oven-sh/bun/releases/download/bun-v$bun_version/$zip"
    (cd "$tmp" && echo "$sum  $zip" | sha256_check) || {
      rm -rf "$tmp"
      echo "$zip didn't match its pinned checksum" >&2
      return 1
    }
    unzip -q -o "$tmp/$zip" -d "$tmp"
    mkdir -p "$bun_dir"
    mv "$tmp/${zip%.zip}/bun" "$bun_dir/bun"
    rm -rf "$tmp"
  }

  # Older Buns this script put in $mb_home/bin go (#1359). The newest of them stays, for a
  # mockingbird started before this update and still running; so do one this run uses and newer
  # ones. A folder with no bun in it (Windows' bun.exe, in a shared home) isn't counted. Only the
  # bun is removed, then its folder if nothing else is in it.
  old_buns() {
    local v d seen="" kept=""
    for v in $({ ls "$mb_home/bin" 2>/dev/null | sed -n 's/^bun-\([0-9][0-9]*\.[0-9][0-9]*\.[0-9][0-9]*\)$/\1/p'; echo "$bun_version"; } |
      sort -u -t. -k1,1nr -k2,2nr -k3,3nr); do
      if [ "$v" = "$bun_version" ]; then seen=1; continue; fi
      d="$mb_home/bin/bun-$v"
      { [ -n "$seen" ] && [ -f "$d/bun" ]; } || continue
      if [ -z "$kept" ]; then kept=1; continue; fi
      case "$(command -v bun)" in "$d"/*) continue ;; esac
      [ -L "$d" ] || { rm -f "$d/bun" && rmdir "$d"; } 2>/dev/null || :
    done
  }

  # Fails if anything is at $dir, a link to nowhere included.
  absent() {
    [ ! -e "$dir" ] && [ ! -L "$dir" ] ||
      fail "$dir already exists and isn't a clone of mockingbird. Set MOCKINGBIRD_DIR to use another folder. If an earlier install was stopped partway there, move that folder away and run this again."
  }
  local dir here before=""
  # Frozen: a rewritten bun.lock would count as a local edit and block the next update.
  local lockfile="--frozen-lockfile"
  here="$(cd "$(dirname "${BASH_SOURCE[0]:-.}")/.." 2>/dev/null && pwd || true)"
  if [ -n "$here" ] && grep -q '"name": "mockingbird"' "$here/package.json" 2>/dev/null; then
    # A contributor's clone: whatever is checked out is what they want to run.
    dir="$here"
    lockfile=""
  else
    dir="${MOCKINGBIRD_DIR:-$HOME/mockingbird}"
    if [ -d "$dir/.git" ] && grep -q '"name": "mockingbird"' "$dir/package.json" 2>/dev/null; then
      before="$(version "$dir")"
      [ -z "$(git -C "$dir" status --porcelain --untracked-files=no)" ] ||
        fail "$dir has local changes, so it wasn't updated. Commit or discard them, then run this again. If they aren't yours, an earlier install was stopped partway: move that folder away and run this again."
    else
      absent
      # A clone is made in a folder of this run's own, then moved into place whole (#1045). Git may
      # still be stopping when that folder is removed, so a removal that fails is tried again.
      mkdir -p "$(dirname "$dir")"
      fresh="$(mktemp -d "$(dirname "$dir")/mockingbird-unfinished.XXXXXX")"
      trap 'trap "" INT TERM; rm -rf "$fresh" 2>/dev/null || { sleep 1; rm -rf "$fresh"; }' EXIT
    fi
  fi
  # The code at the latest release: a fresh clone, what an update needs, or a contributor's clone.
  get_code() {
    [ "$dir" != "$here" ] || return 0
    if [ -n "$before" ]; then
      quietly git -C "$dir" fetch --quiet --tags origin '+refs/heads/*:refs/remotes/origin/*'
    else
      local name="${fresh##*/}"
      quietly git clone "$repo_url" "$fresh/$name"
      quietly to_latest "$fresh/$name"
      quietly absent # Again: a clone can take minutes.
      quietly mv "$fresh/$name" "$dir"
      # A folder made since that check has the clone inside it, under a name only this run uses.
      [ ! -e "$dir/$name" ] || { rm -rf "${dir:?}/$name" && quietly absent; }
    fi
  }

  # A first install downloads a Whisper model (large-v3, 1.1 GB, on an Apple Silicon Mac; small,
  # 0.2 GB, where it runs on the CPU, #202) and about 1 GB of tools and code. A full disk fails now,
  # not partway through a model. An update already has the models, so it isn't held to this.
  local models_dir="$mb_home/models" first=""
  local model=ggml-small-q5_1.bin size="0.2 GB"
  if [ "$(uname -s)-$(uname -m)" = Darwin-arm64 ]; then model=ggml-large-v3-q5_0.bin size="1.1 GB"; fi
  if [ ! -f "$models_dir/$model" ]; then
    first=1
    local free_gb
    # The disk the models go on, which MOCKINGBIRD_HOME can move off $HOME's.
    mkdir -p "$models_dir"
    free_gb=$(($(df -Pk "$models_dir" | awk 'NR==2 {print $4}') / 1024 / 1024))
    [ "$free_gb" -ge 3 ] ||
      fail "mockingbird needs about 3 GB free on the disk with $models_dir, and it has ${free_gb} GB. Free up some space, then run this again."
  fi

  printf '\n\033[1;35m==>\033[0m \033[1mInstalling mockingbird\033[0m (details in %s)\n' "$log_dir/install-*.log"
  [ -z "$first" ] || printf '    This takes a few minutes, most of it downloading %s of models.\n' "$size"

  # The tools and the code don't need each other, so they come down together.
  WORKING="tools and code"
  (STEP=tools && tools) &
  local tools_pid=$!
  (STEP=code && get_code) &
  local code_pid=$!
  await tools "$tools_pid" code "$code_pid"
  STEP=code
  [ -z "$before" ] || whole quietly to_latest "$dir" || report code
  if [ "$os" = linux ]; then
    # This shell's PATH, for the steps below; the shim carries it after.
    bun_ok || export PATH="$bun_dir:$PATH"
    done_ "tools: Bun, ffmpeg (whisper-server comes with the models)"
  else
    done_ "tools: Bun, whisper-cpp, ffmpeg"
  fi
  if [ "$dir" = "$here" ]; then
    done_ "code: this clone as it is, $dir"
  elif [ -z "$before" ]; then
    done_ "code: $(version "$dir")"
  elif [ "$before" = "$(version "$dir")" ]; then
    done_ "code: $before, already up to date"
  else
    done_ "code: updated $before -> $(version "$dir")"
  fi

  WORKING="dependencies"
  (STEP=dependencies && cd "$dir" && quietly bun install $lockfile) &
  await dependencies $!
  done_ "dependencies"

  # The models (pinned and checked in apps/daemon/src/install/download.ts) and the command, together.
  local cli="$dir/apps/cli/mockingbird"
  rm -f "$cli"
  WORKING="models and command"
  (STEP=models && cd "$dir" && export MOCKINGBIRD_PROGRESS="$progress" &&
    quietly bun apps/daemon/src/cli.ts models pull) &
  local models_pid=$!
  (STEP=command && quietly get_cli "$dir" "$cli" || true) &
  local cli_pid=$!
  await models "$models_pid" command "$cli_pid"
  done_ "models"

  # The headless Chrome that captions and motion graphics draw in, and its fonts. Optional: without
  # it captions are plain subtitles, so a failed download warns instead of stopping the install.
  local chrome_failed="$log_dir/install-chrome.failed"
  rm -f "$chrome_failed"
  WORKING="Chrome"
  (STEP=chrome && cd "$dir" && export MOCKINGBIRD_PROGRESS="$progress" &&
    { quietly bun apps/daemon/src/cli.ts models pull chrome || touch "$chrome_failed"; }) &
  await chrome $!
  if [ -e "$chrome_failed" ]; then
    printf '    \033[1;33m!\033[0m Chrome: not downloaded (%s); captions are plain subtitles until `mockingbird models pull chrome` works\n' "$log_dir/install-chrome.log"
  else
    done_ "Chrome"
  fi

  # The command is the Go binary from apps/cli, for the release this clone is
  # on. Without a binary, the shim runs the engine's TypeScript CLI, as before.
  local bin_dir="$HOME/.local/bin"
  local shim="$bin_dir/mockingbird"
  local bun_bin run keep_home=""
  [ -z "${MOCKINGBIRD_HOME:-}" ] || keep_home="$keep$(sq "$mb_home")"
  bun_bin="$(command -v bun)"
  if [ -x "$cli" ]; then
    run="exec $(sq "$cli")"
    done_ "command: $("$cli" --version)"
  else
    run="exec $(sq "$bun_bin") $(sq "$dir/apps/daemon/src/cli.ts")"
    done_ "command: the TypeScript one, no prebuilt command for this version"
  fi
  mkdir -p "$bin_dir"
  # A manual install's link would carry this write into the binary, and the shim would exec itself.
  rm -f "$shim"
  cat >"$shim" <<SHIM
#!/bin/sh
# Written by scripts/install.sh. Re-run it after moving the clone.
# The Go command finds bun on the PATH.
export PATH=$(sq "$(dirname "$bun_bin")"):"\$PATH"
$keep_home
$run "\$@"
SHIM
  chmod +x "$shim"
  old_buns
  # A new Mac doesn't have ~/.local/bin on the PATH, so the install adds it to the login shell's
  # profile, once. This terminal keeps its old PATH, so the last lines give the command's full path.
  local cmd="mockingbird" profile="" in_profile=""
  case ":$PATH:" in
    *":$bin_dir:"*) ;;
    *)
      cmd="~/.local/bin/mockingbird"
      case "$(basename "${SHELL:-}")" in
        # zsh itself says where its files are: ZDOTDIR may be set in ~/.zshenv.
        zsh)
          local zdot
          zdot="$(zsh -c 'printf %s "${ZDOTDIR:-$HOME}"' 2>/dev/null)" || zdot=""
          [ -n "$zdot" ] && profile="$zdot/.zshrc"
          ;;
        # A login bash reads only the first of these, so a new ~/.bash_profile hides ~/.profile.
        bash)
          for profile in "$HOME/.bash_profile" "$HOME/.bash_login" "$HOME/.profile"; do
            [ -e "$profile" ] && break
          done
          [ -e "$profile" ] || profile="$HOME/.bash_profile"
          ;;
      esac
      if [ -n "$profile" ] && grep -qF '.local/bin' "$profile" 2>/dev/null; then
        in_profile=1
      elif [ -n "$profile" ] && printf '\n# Added by the mockingbird installer\nexport PATH="$HOME/.local/bin:$PATH"\n' 2>/dev/null >>"$profile"; then
        in_profile=1
        done_ "PATH: added ~/.local/bin in $profile"
      else
        printf '    \033[1;33mnote:\033[0m %s is not on your PATH. Add it to your shell profile:\n      export PATH="%s:$PATH"\n' "$bin_dir" "$bin_dir"
      fi
      ;;
  esac

  # An update from a version with dictation (v0.3.2 and earlier) removes its
  # background agent and gives the Fn key back (apps/daemon/src/retire.ts).
  if [ -e "$HOME/Library/LaunchAgents/com.mockingbird.agent.plist" ] ||
    [ -e "$mb_home/fn-key.json" ] || [ -e "$mb_home/bin/mockingbird.app" ]; then
    STEP=retire
    (cd "$dir" && quietly bun -e 'import { retireDictation } from "./apps/daemon/src/retire.ts"; retireDictation();') || report retire
    done_ "removed dictation's background agent; dictation is gone from mockingbird"
  fi

  printf '\n\033[1;32mAll set.\033[0m mockingbird %s is installed.\n\n' "$(version "$dir")"
  cat <<NEXT
Give it to your AI agents:

    $cmd setup

It adds mockingbird to Claude Code, Cursor, Codex, Gemini CLI and VS Code,
after asking. \`$cmd doctor\` checks the install.
NEXT
  [ -z "$in_profile" ] || echo 'In a new terminal window, plain `mockingbird` works too.'
  printf 'To update later, run the install command again.\n\n'
}

main "$@"
