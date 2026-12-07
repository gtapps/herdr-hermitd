# herdr-hermitd

[![Release](https://img.shields.io/github/v/release/gtapps/herdr-hermitd?include_prereleases&label=release)](https://github.com/gtapps/herdr-hermitd/releases)
[![herdr](https://img.shields.io/badge/herdr-0.9.5%2B-blue)](https://herdr.dev/plugins)
[![hermitd](https://img.shields.io/badge/hermitd-1.4.54%2B-blue)](https://github.com/gtapps/hermitd)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue)](LICENSE)

Your [hermitd](https://github.com/gtapps/hermitd) agents, right inside [herdr](https://herdr.dev).

Every running hermit gets its own pane next to your other agents, and a "hermits" pane lists them all with their background helpers.

<!-- Screenshot: add assets/hermits.png (the hermits pane next to a resident pane) and uncomment.
![The hermits pane and a resident pane in herdr](assets/hermits.png)
-->

- **Resident panes.** One tab per running hermit. Type in it to talk to the agent, just like `hermitd attach`. herdr shows each resident as idle, working or blocked, and the pane title shows what it is working on.
- **Hermits pane.** Every hermit at a glance, with its background helpers and their state.
- **Sidebar task counts.** Show each hermit's open and waiting tasks in herdr's Agents sidebar.
- **Self-healing.** Panes open when a hermit starts, close when it stops, and come back if you close one by accident.

## Requirements

- herdr 0.9.5 or newer, on Linux or macOS.
- [hermitd](https://github.com/gtapps/hermitd) 1.4.54 or newer, `bun`, and `tmux` 3.2 or newer, plus `docker` for Docker hermits.
- One herdr workspace per hermit, labelled with the hermit's name (or with a pane open in the hermit's project folder).

## Install

```sh
herdr plugin install gtapps/herdr-hermitd
herdr plugin action invoke open --plugin gtapps.hermitd
```

The second line opens the hermits pane now. After that, it opens by itself whenever herdr starts.

To update:

```sh
herdr plugin update gtapps.hermitd
```

To remove it:

```sh
herdr plugin uninstall gtapps.hermitd
```

## Keys

Bind the plugin's actions to any free keys in your herdr config:

```toml
[[keys.command]]
key = "prefix+h"
type = "plugin_action"
command = "gtapps.hermitd.open"
description = "hermits pane"

[[keys.command]]
key = "prefix+shift+h"
type = "plugin_action"
command = "gtapps.hermitd.helpers"
description = "refresh hermit helpers"
```

## Sidebar

Each resident pane reports its hermit's open and waiting task counts as the tokens `$open` and `$waiting`. Add them to a row of herdr's Agents sidebar:

```toml
[ui.sidebar.agents]
rows = [
  ["state_icon", "machine", "workspace", "tab"],
  ["agent", "$open", "$waiting"],
]
```

## How it works

- **Resident panes** hold an `ignore-size` tmux client on the resident's session, so they never resize the window for someone attached with `hermitd attach`. A closed pane reopens within 15 seconds while its hermit runs.
- **The hermits pane** lives in a "hermits" workspace. Helpers load when the pane starts and when you run the "hermitd: refresh helpers" action (`herdr plugin action invoke helpers --plugin gtapps.hermitd`); the header shows when they were last loaded. There is no timed refresh, because each listing starts Claude Code inside the hermit.
- **Data** comes from `hermitd list --json` and `hermitd agents <name> --json`. The tmux session comes from the hermit's `.hermit/state/runtime.json`, and a Docker hermit's container is found by its Compose labels.
- **PATH.** The plugin adds `~/.bun/bin` and `~/.local/bin` to `PATH`, because the herdr server's `PATH` often lacks them.

## Limits

- **Window size.** While nobody else is attached, the resident's tmux window follows the size of its herdr pane.
- **Other `ignore-size` clients.** When a pane starts or closes, the plugin detaches every `ignore-size` client of that resident's session. That is how it cleans up after closed panes, so a client you attached by hand with `-f ignore-size` is detached too.
- **Dropped connections.** If a pane's `docker exec` drops, the pane reattaches, but the old client stays in the container until the pane closes. It does not change the window size.
- **No helper panes.** Helpers show as status lines only. Attaching to one with `claude attach` starts pre-warmed background sessions inside the container, which costs hundreds of MB each.
- **Other accounts.** Helpers that run on another Claude account (hermitd `--account`) are not listed.

## Development

Link a local checkout instead of installing:

```sh
git clone https://github.com/gtapps/herdr-hermitd.git
herdr plugin link ./herdr-hermitd
```

herdr keeps the old manifest when you link again. After changing `herdr-plugin.toml`, run `herdr plugin unlink gtapps.hermitd` and then link again. A linked plugin is skipped by `herdr plugin update`; pull the checkout instead.

Run the tests with `bun test`. Plugin state (`sync.json`, `panes.json`) lives in herdr's state dir for the plugin (`HERDR_PLUGIN_STATE_DIR`), so the scripts only run through herdr. Command logs: `herdr plugin log list --plugin gtapps.hermitd`.

## License

[MIT](LICENSE)
