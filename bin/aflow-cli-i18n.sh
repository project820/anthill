# Sourced by the macOS CLIs. plutil can read the JSON object in cli160.ts
# before Node or npm dependencies have been installed.
if [[ -r "$SRC/scripts/aflow-install-messages.sh" ]]; then
  . "$SRC/scripts/aflow-install-messages.sh"
  AFLOW_CLI_LANG="$(aflow_install_locale)"
else
  AFLOW_CLI_LANG=ko
fi

aflow_cli_message() {
  local text="$1" value="${2-}" key column translated
  case "$AFLOW_CLI_LANG" in
    en) column=0 ;; ja) column=1 ;; zh-Hans) column=2 ;;
    zh-Hant) column=3 ;; es) column=4 ;; fr) column=5 ;;
  esac
  if [[ -n "$column" ]]; then
    key="${text//./\\.}"
    if translated=$(
      /usr/bin/sed '1s/^export default //; $s/ as const;$//' "$SRC/packages/core/src/locales/cli160.ts" |
        /usr/bin/plutil -extract "$key.$column" raw -o - - 2>/dev/null
    ); then
      text="$translated"
    fi
  fi
  print -rn -- "${text//\{0\}/$value}"
}
