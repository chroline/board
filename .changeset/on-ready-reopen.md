---
"@chroline/board": patch
---

`board serve --on-ready` runs the handler again when a task it ran for is ready again (reopened, released, or its lease ran out). It skips a task only while that task's handler still runs.
