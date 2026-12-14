# Codex Command Center

[简体中文](README.zh-CN.md) · [Download ZIP](https://github.com/PrincessPip/codex-command-center/archive/refs/heads/main.zip) · [MIT](LICENSE) · Windows preview 0.1.0

Use the [GPT-6.3 collaboration rules](rules/gpt-6.3-en.md) on their own, or track tasks across Git projects in a local dashboard. Each task has its own acceptance checklist, Git baseline and review history. Closing the dashboard leaves each project's records intact.

This is an independent community project. The dashboard and review prompts are in Chinese.

## Pick a starting point

| Goal | Start here | Requirements |
| --- | --- | --- |
| Use the collaboration rules | [GPT-6.3 template](rules/gpt-6.3-en.md) or the [Chinese rule set](rules/README.md) | Markdown only |
| Explore the simulated panel | Double-click [demo.cmd](demo.cmd) or run `node center.mjs demo --open` | Node.js 24 |
| Track real tasks locally | Follow the steps below | Node.js 24, Git, Python 3.12+ as `python` |
| Connect Codex Desktop | [Opt-in desktop integration](docs/desktop.md) | Compatible Windows desktop, signed-in account and native tools |

Extract the ZIP before starting the demo. It displays three fictional projects and six tasks in memory, with no account setup, runtime npm dependencies or model calls. Use the printed loopback URL if your browser does not open. Stop a preview with Ctrl+C. Previews expire after two hours.

![Offline demo showing six simulated tasks across three projects](docs/demo.png)

## First local task

Extract the source to its own folder. From that folder, use an existing Git working tree with at least one commit. Change the example path below. Registering it does not modify the target repository or your global instructions.

~~~powershell
node center.mjs init
node center.mjs doctor
node center.mjs add notes "C:\dev\notes" Notes
node center.mjs local notes rules
~~~

Read the returned rules, including project-specific guidance. Replace `DIGEST` with the displayed digest. The [sample request](examples/task.json) creates a real local record. Use a practice project or adapt the request before creating it.

~~~powershell
node center.mjs local notes ack DIGEST
node center.mjs local notes create --file examples/task.json
node center.mjs local notes ready T1
node center.mjs local notes show T1
node center.mjs board --open
~~~

The read-only board shows the latest stored task states. `node center.mjs list` returns a JSON summary. A repeated identical request returns its existing record. Changed rules require a new acknowledgment. The local operator can create, revise and hand over tasks. Independent GPT review and cross-thread delivery need a compatible host and explicit authorization. The offline UI cannot issue a passing review.

## Data and removal

The Windows data directory is `%LOCALAPPDATA%\CodexCommandCenter`. It may contain sensitive project paths, task content and, when connected, cached session excerpts and receipts. Keep it private. No server account or remote Git repository is required. This is a trusted local-user tool. Local records do not authenticate multiple users.

Stop previews, run `node center.mjs detach`, and disable any manually registered plugin in the host. Remove the extracted code folder once you have checked its contents. Data and bindings stay in the separate user directory. Reconnect from the same command thread. Enable summary or relay again for each project that needs it. See [operations](docs/operations.md) for backup, verification and removal details.

## Verification

Run `node scripts/check.mjs` from the root. Browser checks also need Microsoft Edge and the locked development dependency.

~~~powershell
npm.cmd ci --prefix project-panel --ignore-scripts --no-audit --no-fund
node scripts/check.mjs --ui
~~~

The tests use disposable Git repositories, synthetic review transcripts and simulated transports. They do not certify live desktop compatibility. See [project operations](docs/operations.md) and [desktop restrictions](docs/desktop.md).

## License

The original code, rule templates and documentation in this repository are available under the [MIT License](LICENSE). Keep the copyright and permission notices when sharing copies or substantial portions. Third-party dependencies retain their own licenses.
