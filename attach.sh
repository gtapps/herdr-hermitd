#!/bin/sh
# Pane process (`resident`), or `release` run by sync.ts.
# The hermit comes in HERMIT_DIR, HERMIT_NAME and HERMIT_RUNTIME (docker|tmux).
mode=$1
dir=$HERMIT_DIR
# herdr's Claude detection cannot see Claude behind docker exec or tmux attach.
export HERDR_AGENT=claude
unset TMUX

# Same lookup hermitd uses for a Docker hermit's container.
container() {
  docker ps -q --filter label=com.docker.compose.service=hermit \
    --filter "label=com.docker.compose.project.working_dir=$dir"
}

hermit_tmux() {
  if [ "$HERMIT_RUNTIME" != docker ]; then tmux "$@"; return; fi
  ctr=$(container)
  [ -n "$ctr" ] && docker exec "$ctr" tmux "$@"
}

# The session the hermit's launch recorded (hermitd reads the same file).
session=$(bun -e 'try { console.log(JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")).tmux_session || "") } catch {}' \
  "$dir/.hermit/state/runtime.json")
session=${session:-hermit-$(basename "$dir")}

# Detaches this plugin's clients, the only ones attached with ignore-size. A closed
# pane ends `docker exec` on the host, but its tmux client stays in the container.
release() {
  hermit_tmux list-clients -t "$session" -F '#{client_name} #{client_flags}' 2>/dev/null |
    while read -r client flags; do
      case $flags in *ignore-size*) hermit_tmux detach-client -t "$client" ;; esac
    done
}

# Once, before the first attach: clients that closed panes left behind. Repeating it
# on retries would let two panes on one hermit keep detaching each other.
release
[ "$mode" = release ] && exit 0

while :; do
  # ignore-size: an operator attached with `hermitd attach` keeps their own size.
  if [ "$HERMIT_RUNTIME" != docker ]; then
    tmux -u attach -t "$session" -f ignore-size
  elif ctr=$(container) && [ -n "$ctr" ]; then
    docker exec -it "$ctr" tmux -u attach -t "$session" -f ignore-size
  else
    echo "[hermitd] $HERMIT_NAME has no running container"
  fi
  echo "[hermitd] detached from $HERMIT_NAME; retrying in 3s"
  sleep 3
done
