#!/bin/sh
# herdr runs plugin commands with the server's PATH, which often lacks the
# default install dirs of bun and hermitd.
PATH="$HOME/.bun/bin:$HOME/.local/bin:$PATH"
export PATH
exec "$@"
