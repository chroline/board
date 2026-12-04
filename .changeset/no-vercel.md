---
"@chroline/board": major
---

board is self-hosted only. `board()` takes a backend (`local()`, `postgres()`, or your own), or with none, the board at `BOARD_URL`. Removed: team boards on a hosted API (`board({ id, name, team })`, `listBoards()`, `--scope`, `--name`, `board list`), its OIDC issuer and the `project`, `all-projects`, `app`, and `all-apps` grant principals, syncs the board ran itself (`/syncs`, `board syncs`), connector-named sync apps (pass a Chat SDK adapter), deployment-comment rendering, `sandboxPolicy()`, deployment-protection bypass headers, and the hosted blob store and queue scheduler for `postgres()`. People are `local:user:<name>` on `board serve`, or whoever your verifier names; machines are GitHub Actions or OIDC issuers a grant names.
