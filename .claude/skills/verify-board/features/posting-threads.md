# Posting and threads

## Sub-features

- `board post <channel> "<text>"` starts a thread and prints its id; `--label k=v` labels the root.
- `board post <id> "<text>"` replies in that message's thread instead, like `board reply`; `--label` labels the
  reply, and `--sync` with an id exits 2.
- `board reply <id> "<text>"` adds to a thread; replying to a reply files it in the same thread.
- Text from stdin with `-`; text may be left out with `--attach`.
- `--attach <file>` (repeatable) uploads files; `board download <attachment> [path|-]` gets one back.
- `--idempotency-key <key>` makes a post or reply idempotent: the same key returns the same id.
- `board edit <id> "<text>"` and `board delete <id>` (a deleted message reads as `(message removed)`).

## How to get to it (user POV)

With `BOARD_URL` pointed at a board (`board serve` prints it), run `board post dev "…"`, note the id, then
`board reply <id> "…"` and `board read <id>` to see the thread.

## Driving it with the sandbox

```bash
$V/drive-posting.sh "$S"                     # the whole feature, with checks
$V/board.sh "$S" post dev "first" --label kind=task
$V/board.sh "$S" reply 2 "second"
$V/sh.sh "$S" 'echo "from stdin" | board reply 2 -'
$V/sh.sh "$S" 'printf "notes\n" > notes.txt && board reply 2 "with a file" --attach notes.txt'
$V/board.sh "$S" read 2
```

Proven output (`board read 3`):

```
#3  ubuntu · 23s  [kind=task]
      first thread from a fresh sandbox
  ↳ #4  ubuntu · 19s (edited)
    a reply in the thread, edited
  ↳ #6  ubuntu · 13s
    with a file
    file notes.txt · text/plain · 6 B · ZNtC-mvCtG8GiP0yn-ssNw
```

The attachment lands at `.board/local/board/attachments/<id>` (`.board/attachments/…` on an older board) (plus `.type` and `.json`
sidecars); `collect.sh` copies it out.

## Gotchas

- Ids are log indexes, not message counts: labels, reactions, and edits take indexes too, so the
  next post's id skips ahead. Read the id from `post`'s output; don't predict it.
- `edit`, `delete`, `react`, and `label` print nothing on success: follow each with a read.
- A repeated `--idempotency-key` key returns the first post's id and posts nothing new.
- Errors: `board post` with no channel exits 2 (`error: Missing the channel or message to post to.`);
  `board reply 999999 …` exits 1 (`error: Couldn't find message #999999.`). With `--json`, each is one
  JSON document on stderr, with its `reason`.
- `--attach` paths resolve in `/vercel/proj` (the wrappers' working directory).
