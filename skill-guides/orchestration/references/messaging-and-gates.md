# Messaging and gates

Handle a whole `check` batch before the next `check`.

Groups (`@all`, `@idle`, `@codex`, ...) reach the live workers of your Run;
`@worktree:<id>` also reaches coordinators in that workspace. Use groups only
for deliberate fan-out.

To reach an agent on a paired server, use `send --on <server>`; a reply to mail
from another server needs no flag. See
[Placement and remote execution](placement-and-remote.md).

A question closes when its worker's Dispatch finishes, and a finished
worker's report takes no reply: `reply` refuses both with `dispatch_inactive`
and names the next step. To give the worker more work, use
`send --to dispatch:<dispatch_id>`. When its report waited on the user
(`--awaiting review` or `--awaiting reply`) and the user has accepted the
result or answered, record that with
`ORCA orchestration accept --dispatch <dispatch_id> [--note "..."]`: it
records only, never wakes the worker, keeps the first record when repeated,
and `--undo` removes it.
