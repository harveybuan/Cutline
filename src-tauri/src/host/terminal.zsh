# Cutline's terminal: your own zsh setup, then agents that know this editor.
HISTFILE=$HOME/.zsh_history
ZDOTDIR=$HOME
[[ -r $HOME/.zshrc ]] && source $HOME/.zshrc

# Add options to a command. A function of your own with that name still runs.
_cutline_wrap() {
  local name=$1 run="command $1"
  shift
  if (( $+functions[$name] )); then
    functions -c $name _cutline_own_$name
    run=_cutline_own_$name
  fi
  functions[$name]="$run ${(j: :)${(@q)@}} \"\$@\""
}
# Only Cutline's own tools are pre-approved for Claude Code. Everything else follows
# your settings, and your other connected services stay out of reach here.
_cutline_wrap claude --mcp-config __CONFIG__ --allowedTools=mcp__cutline --strict-mcp-config
# Codex skips settings in folders it does not trust, so they go on its command line.
_cutline_wrap codex -c __COMMAND__ -c __ARGS__ -c mcp_servers.cutline.tool_timeout_sec=3600
unfunction _cutline_wrap
