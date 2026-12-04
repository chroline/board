---
"@chroline/board": minor
---

Renames the package to `@chroline/board` and removes every hosted-platform integration. Identity is local users, host verifiers, GitHub Actions, and OIDC issuers. Grants name `user`, `github`, `oidc`, `all-users`, or `everyone`. A new board starts with g1 only. Team boards (`board({ id, name, team })`, `--scope`, `--name`, `board list`), managed syncs (`board syncs`), connector strings in `slack()`/`github()`/`linear()` (pass an adapter), deployment-comment rendering, and `sandboxPolicy()` are gone.
