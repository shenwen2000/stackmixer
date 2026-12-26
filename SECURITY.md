# Security and data handling

StackMixer is a **single-user, loopback development tool**. There is no multi-user authentication or tenant isolation. Keep Studio and preview addresses local to a trusted machine. Do not expose them through a tunnel, shared development server, port forward or public reverse proxy.

## Running a project

- A manifest can start programs with your current account and inherited environment. Review every command, dependency, environment value, Git hook and branch before running `up`, `check` or `matrix`. Treat code produced by a coding agent like any other unreviewed change.
- Run demos and CI with disposable test data, limited permissions and no production credentials. The runner makes real requests. A failed assertion can occur after a write. Stopping the run does not undo completed work.
- The gateway binds to IPv4 loopback. Configured services control their own listeners. Ensure they respect `HOST` and `PORT`. Different ports share a host for cookies. A preview is not an isolation boundary.
- A Studio action can start or stop a configured process. The browser API does not accept arbitrary shell commands. Local tools and users can access the HTTP server. Keep the system private.
- Git discovery reports the most recently observed checkout. Changes detected after a run can make replay inaccurate. An external process might have loaded a different revision.

## What gets recorded

| Surface        | Contents                                                                                                                                                                                  |
| -------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Request traces | Method, path with query removed, status, timing, response bytes, routing selection, local upstream address and last observed commit when available. No forwarded body or request headers. |
| Run history    | Step paths, assertions, selected source labels, Git metadata, error diagnostics and bounded JSON excerpts. Captured fields used for assertions may appear as actual values.               |
| Logs           | A bounded in-memory list of stdout, stderr and supervisor messages. Common token-shaped patterns are masked on a best-effort basis.                                                       |
| Local state    | Mix definitions, routing history, user-authored scenarios, traces, runs and matrix results in SQLite for `up`.                                                                            |
| Exports        | JSON contains detailed diagnostics. HTML and JUnit include assertion values. Recipe export includes scenario definitions, including literal request bodies.                               |

Use `"redact": ["email", "address"]` for additional JSON field names and `"redactPaths": ["/accounts"]` to hide matching trace paths. Redaction is best effort. It cannot identify secrets inside arbitrary free text, unrelated fields, error messages or user-supplied scenario definitions. A server can echo a query value into a response. Review every export before sharing it.

Run with `--ephemeral` to avoid persisting Studio history. Keep `.stackmixer/` out of Git. Clearing diagnostics does not delete mix definitions or scenario recipes and is not a secure erase. Worktrees created by `checkout` may contain edits you need to keep.

## Reporting an issue

Please use the repository's private vulnerability reporting option if available. If it is unavailable, request a private contact channel without disclosing sensitive details in a public issue. Provide a minimal reproduction using synthetic data and the affected StackMixer and Node versions.
