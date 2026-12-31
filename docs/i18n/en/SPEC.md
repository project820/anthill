# Agentic Flow MVP Contract (v0.1, 2026-11-23)

This local app lets Codex and Claude Code execute a user-drawn flow in order, lets LLMs read node and edge comments and propose edits, and lets multiple windows and agents edit together in real time. It is for one user on this Mac. The server listens only on 127.0.0.1.

Shared types and pure functions live in `packages/core`. They include `FlowDoc`, `Op`, `applyOps`, `executableDoc`, `lint`, `validate`, `toStrictSchema`, `evalRule`, `renderTemplate`, `newId`, the message types `ClientMsg`/`ServerMsg`, `Thread`, `AssistantMessage`, `AssistantProposal`, `AssistantQuestion`, `Run*`, and `StepPacket`.
Use `import { ... } from '@aflow/core'`.

## 0. Data Model

`FlowDoc` stores flow settings (`flow`), nodes (`nodes`), and edges (`edges`).

| Field | Storage rules |
|---|---|
| `flow.mode` | `agentic` represents an executable flow. `concept` represents a document for organizing ideas. Defaults to `agentic`. |
| `flow.arrange` | `auto` lays out nodes using `parent` and `order`. `free` uses stored coordinates. Defaults to `auto`. |
| `flow.theme`, `flow.canvas` | Store the theme ID and the canvas color and grid. When omitted, use the default theme and its canvas settings. |
| `node.style` | Stores node appearance, including fill, border, text, and shape. Specified values override theme defaults. |
| `flow.styles` | Stores style swatches with a name and target type. Applying a swatch copies its values to the node or edge `style`. |
| `flow.edge_types`, `edge.type` | An edge type stores `id`, `name`, `description`, `style`, and `exec`. Store the edge type ID in the edge's `type`. |
| `edge.style`, `edge.description` | Store the edge appearance and description. Appearance overrides apply in order from the theme to the type to the individual edge. |
| `node.inputs`, `node.outputs` | Store the port `id` and `label`. May also store `description` and `schema` as needed. |
| `edge.source_port`, `edge.target_port` | Store the source and target port IDs. When omitted, use the first declared port on that side. |
| `node.gate` | Stores the gate logic, `or` or `and`. Defaults to `or`. |
| `node.group`, `collapsed`, `w`, `h` | Store the containing group ID, the group's collapsed state, and its expanded dimensions. Within a group, a node's `x` and `y` are relative to the group's top left. |
| `node.link` | Group nodes only. Stores only `{flow: source board ID}`. At view or run time, read the contents from the source and expand them using `groupID--nodeID`. Append more `-` characters if an item already starts with that name. Allowed only on `concept` boards. Reject self-links, cycles, and links to missing boards. Undoing a link deletion on this board is allowed even if the source is missing. Expand up to six levels and 5,000 nodes. `w` and `h` are the last saved dimensions. If the source dimensions change, save the new dimensions on the next edit. |
| `node.model`, `effort`, `skills` | Store the model ID, reasoning effort, and array of skill names for agent nodes and decisions without a rule. Flag empty strings as validation errors. |

Empty input and output lists use `in` and `out`, respectively. Port IDs must be unique within each direction. In `agentic` mode, an input port marked `required: true` must have an incoming edge. A required group input port must have an incoming edge from outside the group. Output ports may specify a `when` value that corresponds to a decision or approval outcome. Port schemas are passed to agents as definitions. Step output validation follows the existing `output_schema` contract.

Group membership is independent of `parent` in the layout tree. Add a group before adding its members. Membership may reference only existing groups and must be acyclic. When a group is deleted or changes kind, move its direct members up to its former containing group. Add the removed group's `x` and `y` to each node to preserve its position on screen. Start and end nodes must stay outside groups. Execution edges must cross group boundaries through group ports. Descriptive edges may cross group boundaries freely.

Setting an optional field to `null` in `node.update` or `edge.update` removes the field. `edge.add` and `edge.update` do not store empty strings for `source_port`, `target_port`, `when`, `type`, or `description`.

`flow.update` updates only the specified settings. Setting `theme`, `canvas`, `styles`, `edge_types`, `mode`, or `arrange` to `null` removes the setting.

### 0.1 Concept Mode Validation

In `concept` mode, both edge endpoints and layout-tree parents must still exist. Validation also checks group membership, membership cycles, empty groups, and start or end nodes within groups. It checks gate values and duplicate port IDs. For edges other than those attached to notes and descriptive edges (`exec: false`), it also checks group boundaries, connections on both sides of ports, and port IDs.

The following execution rules apply only in `agentic` mode.

| Execution rule | Code |
|---|---|
| Start and end counts and edge direction | `start_count`, `no_end`, `start_incoming`, `end_outgoing` |
| Draft nodes and edges on note nodes | `draft_node`, `note_edges` |
| Execution node connections and joins | `no_incoming`, `no_outgoing`, `missing_join` |
| Task commands and assigned agents | `task_no_run`, `agent_missing` |
| Decision rules and outcomes | `no_outcomes`, `bad_rule`, `decision_no_rule`, `when_missing`, `when_unknown`, `outcome_uncovered` |
| Approval paths | `approval_when`, `approval_no_approved`, `approval_no_rejected` |
| Conditions and required connections for execution edges and ports | `when_not_allowed`, `port_when_ignored`, `port_required` |
| Reachability from start to end and cycle bounds | `unreachable`, `dead_end`, `unbounded_cycle` |

## 1. Server (packages/server)

- Run `node --disable-warning=ExperimentalWarning --import tsx packages/server/src/main.ts` or `npm start` from the root. Use Node 22.13+ and its built-in `node:sqlite` (DatabaseSync). External database dependencies are prohibited.
- Environment variables are `AFLOW_PORT` (default 4848), `AFLOW_DATA` (default `<repo>/app/data`), `AFLOW_HOST` (default 127.0.0.1), `AFLOW_DEV_ORIGIN` (development server Origin, unset by default), `AFLOW_ASSISTANT_AGENT` (initial default assistant agent, defaults to `codex`), `AFLOW_OPENCODEX_URL` (default `http://127.0.0.1:10100/v1`), `AFLOW_TAILNET_ORIGIN` (Tailscale serve address, unset by default), `AFLOW_TAILNET_USERS` (comma-separated Tailscale logins allowed at that address, defaults to everyone on the same tailnet), `AFLOW_NAME` (server name shown when choosing where to run, defaults to this Mac's name), `AFLOW_OWNERS` (comma-separated owner email addresses), and `AFLOW_LOGIN_URL` (shared sign-in server, defaults to `https://anthill-login.vercel.app`, disabled with `0`).
- One server stores all boards. A single computer owns each run from start to finish. The server is the default, and an added Mac can be selected per board. An added Mac runs `packages/server/src/machine-main.ts` and opens a single outbound socket to the server. The server never opens a connection to that Mac.
- HTTP and WebSocket accept only loopback Host values. If `AFLOW_TAILNET_ORIGIN` is configured, they also accept Tailscale serve requests to that address. If `AFLOW_TAILNET_USERS` is set, accept only requests whose Tailscale-reported login is on the list. Otherwise, accept any signed-in user. If a request has an Origin, its scheme and port must match the actual listening address. Treat `localhost`, `127.0.0.1`, and `[::1]` as the same host. The loopback address in `AFLOW_DEV_ORIGIN` is allowed separately as a development Origin.
- Serve `packages/web/dist` at `/` if it exists, with index.html as the SPA fallback.
- The same-origin web UI requires sign-in to edit boards and brainstorming records. Identify browser requests by `X-Anthill-Desktop`, Fetch Metadata, and origin. Return 401 when the browser is signed out. Accept loopback requests from programs on this Mac, including MCP, without sign-in. This check does not authenticate other processes on the same computer. It does not apply to installations that have a lock configured or to the lab.
- Sign-in is per account. Tokens consist of the `s_` prefix and 32 random bytes, and are sent in the `X-Human-Token` header. Store only token hashes in the database. Delete them 90 days after last use. Keep authentication values out of addresses and logs.
- Determine owners using `AFLOW_OWNERS` first, then this Mac's Tailscale account (when `AFLOW_TAILNET_ORIGIN` is set), then the first account to sign in with Google on this Mac. Anyone who uses one-click sign-in on this Mac is always an owner. Only owners can access project files, approve commands, select the Mac for runs, and manage sharing. Before sharing is enabled, other signed-in users may also delete boards.
- The shared sign-in server (`login/`) handles Google sign-in. Anthill generates a state and verifier and sends only the challenge. Exchange the returned ticket and the verifier for the name, email, and photo via `POST <shared address>/token`. The shared server stores nothing.
- For testing, use the value of the `AFLOW_HUMAN_TOKEN` environment variable as the token when set.
- Read the actor from the `x-actor` request header (for example, "me", "codex", or "claude"). Defaults to "anonymous".
- All responses are JSON. Errors return `{ "error": "message" }` with a 4xx/5xx status.

### 1.1 Storage

Store app data in `<data>/aflow.db`. The server acquires a SQLite lock on `<data>/aflow.lock.db` before initialization. If another server uses the same directory, refuse to start and report an error in Korean. The lock is released on both graceful and forced shutdown.

The tables preserve the following data.
- flows(id, title, layout, rev, created_at, updated_at)
- flow_settings(flow_id, json) — stores the theme, canvas, style swatches, edge types, mode, and layout mode.
- nodes(flow_id, id, json) / edges(flow_id, id, json) — FlowNode and FlowEdge may be stored as JSON.
- oplog(flow_id, rev, actor, ops_json, ts) — logs all edit operations for auditing and rollback.
- oplog_effects(flow_id, rev, effects_json) — records cascading edits caused by node removal or group kind changes. Used to check proposal conflicts.
- oplog_sources(flow_id, rev, source, talk) — records which edits a guest or a program made instead of a person at a screen, and the conversation behind them. Used to tell a following conversation only about the person's edits.
- threads(id, flow_id, json) — the entire Thread may be stored as JSON.
- assistant_messages(flow_id, id, json, created_at) — stores assistant conversations and proposal states. Deleting a flow deletes its conversation.
- runs(id, flow_id, flow_rev, status, inputs_json, snapshot_json, created_by, created_at, updated_at)
- steps(run_id, node_id, visit, json), approvals(run_id, node_id, visit, json), run_events(run_id, seq, json)
- pending_joins(run_id, node_id, visit, from_json) — stores actual arrivals while a join waits. Legacy rows lack provenance.
- effects(key PRIMARY KEY, run_id, node_id, visit, status 'reserved'|'done'|'unknown'|'released', result_json, ts)
- trusted(flow_id, node_id, command_hash, argv·cwd·file identity). Stored by the combination of the three keys.
- agent_receipts — records Submarine proposals and the results of saves and undos.
- machines — stores the added Mac's name, key hash, the ID of the data folder first connected, last connection time, and lists of models and skills. Never stores the raw key.
- board_places(flow_id, machine_id) — boards assigned to a Mac other than the server.
- runs_away(run_id, machine_id, order_json, stop_by, over, ended) — runs owned by another Mac. `ended` is the order in which the run ended on that Mac.
- taken(run_id, kept, allowed_json, ended), machine_self(key, json) — exist only in the added Mac's data. Record received runs, the numbers the server acknowledged storing, this Mac's ID, and the number of finished runs.
- confirm_devices — name, kind, public key, date added, and last use of each approval device. The private key stays in that Mac's Secure Enclave or on the phone.
- confirm_state(key, json) — the server ID and the deadline for first-time enrollment.
- talks(id, program, created_at, opened_at), sketches(flow_id, talk_id, at, summary, kept_at) — conversations and the temporary boards they drew. A row with `kept_at` is an ordinary board.
- fold_boundaries — records when groups were collapsed on each board. Used to keep conversations from before the collapse out of Submarine requests.
- Do not seed boards on first launch. The UI suggests creating a `New board` and using the `Walkthrough`.

### 1.2 HTTP API (prefix /api)

Flows and Editing
- `GET /api/flows` → `{flows: Flow[]}`
- `POST /api/flows` body `{title, mode?: 'agentic'|'concept', sketch?: boolean|string, summary?}` → `{doc: FlowDoc, url}`. When `sketch` is true, the board becomes a sketch of the conversation in `X-Anthill-Talk`. A conversation ID can also be given directly. If the ID is unknown, return 409 and the five latest conversations in `recent`. `summary` is one line of up to 200 characters. `url` is the board link at the address the request came to. The default `agentic` creates start and end nodes and 1 edge. `concept` creates one `draft` node titled 'Topic'.
- `GET /api/flows/:id` → `{doc: FlowDoc, threads: Thread[], lint: LintResult, expected_links?}`. Include `expected_links` only when an owner or agent reads a board with links. Send it unchanged when starting a run.
- `DELETE /api/flows/:id` (human or personal board window) → `{ok:true}`
- `GET /api/flows/:id/links?with=<flowId>` (owner or signed-in UI) → `{boards, quotedBy}`. `boards` collects boards linked from this board across multiple levels. An inaccessible board is `null`. Each board is `{title, rev, version, doc, runDoc?}`. `version` is the version number of the source board’s brainstorming state. Include `runDoc` only when the executable document differs from `doc`. If `with` is supplied, include that board too. `quotedBy` lists the boards that link to this board. `direct` is true for a direct link. Withhold `quotedBy` from editors.
- `POST /api/flows/:id/ops` body `{ops: Op[], base_rev?: number}` → `{rev, doc}`. Apply atomically with `applyOps`, increment rev by 1, record the operations in oplog, and broadcast `{type:'ops',rev,ops,actor}` over WebSocket to subscribers of the same flow. Return 400 on failure. Record `base_rev` without using it as a rejection condition because operations are ID-based and can be applied as sent.
- When node deletion removes a comment thread's target, set its status to 'orphaned' and broadcast threads.
- `GET /api/flows/:id/lint` → LintResult
- `GET /api/flows/:id/history/:item` → `ItemHistory`. Returns `{created?, entries, more, moves, partial}` for one node or edge. Read up to the 200 most recent entries from oplog, newest first. Count position-only changes in `moves`. Editors receive only history for their board since their invitation, with `partial` set to true.
- `GET /api/flows/:id/oplog?since=<rev>` → `{entries:[{rev,actor,ops,ts}]}`

Comments (Threads)
- `GET /api/flows/:id/threads` → `{threads}`
- `POST /api/flows/:id/threads` body `{target_type, target_id, anchor?, body, assignee?}` → `{thread}`. For an edge target, the server fills in anchor.source/target/quote (the label). For a node, quote=title. Set base_rev to the current rev.
- `POST /api/threads/:tid/messages` body `{body}` → `{thread}`
- `POST /api/threads/:tid/claim` body `{lease_s?: number}` (default 600) → `{thread}`. Allowed only when status is open or claimed with an expired lease. Set claimed_by=actor.
- `POST /api/threads/:tid/proposal` body `{ops: Op[], summary}` → `{thread}`. applyOps must succeed on the current document. Lint the resulting document. The server issues a unique `proposal_id` for each submission. Set checks to the lint result, status='proposed', and base_rev to the current rev. If applyOps fails, return 400 with a message.
- `POST /api/threads/:tid/accept` (human only) body `{proposal_id, op_indexes?: number[]}` → `{thread, rev}`. Apply only the selected operations, or all operations if omitted, to the **latest document** and validate again. On failure, return 409 with the reason. On success, increment rev, record oplog, and broadcast as for any edit. Set thread.status='applied' and record applied_rev. Return 409 if the requested `proposal_id` differs from the current proposal or the proposal has already been applied.
- `POST /api/threads/:tid/reject` (human only) body `{proposal_id, reason?}` → status='open', proposal=null, and append the rejection reason to the messages. Compare the current proposal ID in the transaction and return 409 if it differs.
- `POST /api/threads/:tid/resolve` (human only) → status='resolved'.
- Broadcast `{type:'threads', threads:[thread]}` whenever a thread changes.

Flow Assistant

In the paths below, `/assistant` stands for `/api/flows/:id/assistant`.

| Request | Body or query | Response and conditions |
|---|---|---|
| `POST /api/flows/:id/plan` | | For `action` set to `polish`, refines `goal` and returns `{goal, asks}`. For `plan`, returns the step plan `{steps}`. If `ids` is supplied, plans only those nodes. Leaves the board unchanged. |
| `POST /api/flows/:id/outline` | | Returns the model's contributions when expanding long text. For `action` set to `survey`, returns branches. `names` returns names for the pieces and alternative values, `grow` returns details, and `links` returns relationships. Maximum text length is 400,000 characters. Leaves the board unchanged. |
| `GET /api/shelf`, `POST /api/shelf` | | Reads and edits projects that group boards, and pinned boards. The POST `action` is one of `create`, `rename`, `remove`, `move`, or `pin`. `create` and `move` accept multiple boards (up to 1,000) in `flow_ids`. If any board is missing, make no changes. |
| `GET /api/search?q=` | | Searches board titles, project names, and node titles and contents. |
| `GET /api/models` | | Returns `{harnesses: {codex, claude, grok}, efforts, gateway}`. Each harness has `models: [{id, label}]`. Codex `source` identifies where the list came from and is one of `cli`, `opencodex`, or `default`. `gateway` is the user's chosen connection mode (`cli` or `opencodex`). Change it with `gateway` in `PUT /api/settings`. `installed` indicates whether the program is installed on this Mac. Cache the OpenCodex list for 5 seconds and the CLI list for 10 minutes. If OpenCodex is off, return the Codex CLI list. If neither provides a list, return an empty list and `default`. |
| `GET /api/settings` | | Returns `{assistant, favorites?, composer, imageEngine, mentions}`. `mentions` gives the model used for @mentions as `{model, effort}` for each of `{Codex, Claude}`. `composer` is the model for “Refine with AI” and “Plan”. `imageEngine` is the default image engine for newly planned steps. |
| `GET /api/engines` | | Returns `{grok: {installed, ready}}`. Cached for 5 seconds. |
| `GET /api/connections[?again=1]`, `POST /api/connections` | `{agent: 'codex', 'claude' or 'grok'}` | Returns installation, sign-in, and registration status, and model counts in `{codex, claude, grok, proxy, models}`. For each harness, `tools` is the MCP registration and `skill` is one of `none`, `ready`, `old`, or `other`. `other` means the user set it up. `again=1` also reloads the model list. POST registers MCP and the skill together. It writes only when there is no entry, or when the entry is this app's own and its executable is gone. It leaves the user's own setup alone and restores the earlier entry if registration fails. On a server with sharing enabled, POST returns 409 and GET returns a command in `byHand` for the user to run with the invitation key in place of `YOUR_KEY`. The response excludes raw CLI output. |
| `GET /api/update`, `POST /api/update/check`, `POST /api/update/restart` | restart takes `{commit, stop_runs?}` | Requires a signed-in UI or owner privileges. Returns `{state, version?, ready?, checkedAt?, error?, running}`. `state` is one of `off`, `latest`, `preparing`, `ready`, `custom`, `failed`, or `returned`. `commit` is the `ready.commit` shown in the UI. Return 409 if it has changed in the meantime. If steps are running, restart returns 409 unless `stop_runs: true` is supplied. The repository address is omitted. |
| `PUT /api/settings` | `{assistant?, favorites?, composer?, imageEngine?, mentions?}` | Requires a signed-in UI or owner privileges. Saves settings in SQLite `settings` and returns the updated settings. |
| `GET /api/skills` | | Returns `{skills: [{name, description, path, source}]}`. Caches the list for 30 seconds. |
| `GET /api/session` | | Does not require sign-in. Returns `{known?, google, invited, server, account?}`. `known` is an account that already recognizes this device. |
| `POST /api/session`, `DELETE /api/session` | `{}` | Sign in as `known` to receive `{token, account}`. Accept requests only from this app's UI. DELETE ends only the current token. |
| `POST /api/session/google`, `POST /api/session/google/finish` | `{}`, `{code, state}` | The first returns `{url, state}` for the redirect. The second returns `{token, account}`. Return 403 for an account that cannot sign in. |
| `GET /api/machines` | | Requires a signed-in UI or owner privileges. Returns `{machines, boards, address?, here?}`. `here` is the device currently in view. The first item in `machines` is the server (`id: 'server'`). `boards` contains only boards assigned to Macs other than the server. `address` is the address other Macs use to find the server. |
| `POST /api/machines/:id`, `DELETE /api/machines/:id` | `{name}` | Requires owner privileges. Removing a Mac fails that Mac's runs, disconnects its folder links, and reassigns its boards to the server. |
| `POST /api/machine/join` | `{name}` | Accepts requests only from this Mac or devices signed in with an owner's Tailscale account. Adds a Mac and issues the key it will use. Called by `bin/aflow-machine join`. |
| `POST /api/flows/:id/place` | `{machine}` | Requires a signed-in UI or owner privileges. Assigning the board to another Mac requires owner privileges. Returns 409 if a run is active or the board has a linked folder. |
| `GET /api/machine/*`, `POST /api/machine/files`, `PUT /api/machine/images/:run/:name` | | An added Mac calls these with `Authorization: Bearer <key>`. Exchanges files, images, and daily backups. |
| `GET /api/presence` | `flow_id?` | Returns `{participants: [{actor, flow_id, flow_title, selection: [{kind, id, title}], has_cursor}]}`. Shows current connections and selections. |
| `GET /assistant` | | Returns `{messages, busy}`. |
| `POST /assistant` | `{body, intent?, agent?, model?, effort?, answers?}` | Requires a signed-in UI or owner privileges if the selected agent runs a CLI. Returns `{messages: [user, pending]}` immediately. Returns 409 if a request is in progress. |
| `POST /assistant/:msgId/apply` | `{proposal_id, op_indexes?}` | Requires a signed-in UI or owner privileges. Applies the proposal to the current document and returns `{message, rev, doc}`. On conflict, marks the proposal `stale` and returns 409. |
| `POST /assistant/:msgId/reject` | | Requires a signed-in UI or owner privileges. Marks the proposal `rejected` and returns `{message}`. |
| `POST /assistant/:msgId/reply` | `{body, questions?, ops?, summary?, base_rev?}` | Completes a pending manual request and returns `{messages: [message]}`. Send the document revision read by the manual agent in `base_rev`. If omitted, uses the revision at the time of the reply. |
| `POST /assistant/cancel` | | Marks the pending request `canceled`. Stops the running CLI and returns `{messages}`. |
| `POST /assistant/clear` | | Requires a signed-in UI or owner privileges. Clears the conversation and returns `{ok: true}`. Returns 409 if a request is in progress. |
| `GET /api/assistant/pending` | `flow_id?`, `wait?` (0–600 seconds, default 0) | Returns `{requests: [{message, messages, answers, doc, lint}]}`. If there are no pending manual requests, waits for `wait`. Returns an empty array if the wait expires without a request. |

`intent` is one of `draft`, `tidy`, or `chat`. Defaults to `chat`. `agent` is one of `codex`, `claude`, or `manual`. Send question IDs and answer strings in `answers`. `manual` requests wait for an MCP reply or cancellation. Pending manual requests survive server restarts.

For the same agent, omitted `model` and `effort` use the saved settings. When changing agents, omitted values become `null`. `null` uses the CLI default. Messages record the `model` and `effort` used for the request.

List skills from the project's `.agents/skills` and from `.codex/skills`, `.agents/skills`, and `.claude/skills` in the home directory. Look for `SKILL.md` in the immediate children of each directory and of its `.system` subdirectory. Follow symbolic links and list duplicate names by source. Step execution resolves names in order by project, assigned harness, and the remaining list. The packet includes resolved skills in `skills: [{name, path}]` and unresolved names in `missing_skills`.

Questions store `{id, text, options, node_id}`. `node_id` is `null` if no node is relevant. Proposals store the operations, summary, revision checked at creation, and lint result. Applying a proposal updates the edit log and revision and broadcasts `ops`. Apply the selected operations even if the revision differs, provided they can be applied to the current document. On failure, mark the proposal `stale` and return 409 with '문서가 바뀌어 제안을 적용할 수 없습니다. 다시 요청해 주세요.'.

Runs
- `POST /api/flows/:id/runs` body `{inputs?: object, expected_rev?: number, expected_links?: object}` → `{run: RunDetail}`. Convert a `concept` board to its executable view (`runView`) for validation and execution. Add start and end nodes automatically. On lint errors, return 400 with `issues`. Freeze the current document as a snapshot when the run starts. If `expected_rev` is supplied, return 409 on a document revision mismatch. `expected_links` is the source board version information read by the UI, as `{board ID: {rev, version} | null}`. Include all indirectly linked boards. If any entry differs, return 409 without saving the run. Skip the comparison if the HTTP request omits the field. MCP `run_start` does not run a board with links if the value was neither supplied nor previously read via `flow_get`.
- `GET /api/flows/:id/runs` → `{runs: Run[]}` (newest first)
- `GET /api/runs/:rid` → `{run: RunDetail}`. Exclude lease tokens from `RunDetail` in HTTP and WebSocket responses. The server issues the token only in the `StepPacket` returned when claiming a lease.
- `POST /api/flows/:id/files?name=` (raw file body) → `{file: FileRef}`. Use the content SHA-256 as the ID and store the file in `files/`. `FileRef.reads` indicates what the model can read (text, picture, both, none). Open third-party archives and documents in a separate process (`file-reader.ts`) with time and memory limits.
- `GET /api/flows/:id/files/:sha[?look=1]` → the original file or the image the model sees. Guests receive only files attached to that board. Files other than photos, video, and audio are available only as downloads.
- `POST /api/pdf` `{html, width?, height?, margin?}` → PDF. Prints through WebKit on macOS and blocks scripts and external resources.
- A node's `files` go into `StepPacket.files` for connected steps. If there is a `control` (pick, scale, file, text), the server recalculates the `answer` for pick and scale. `flow.presets` stores values under the view name.
- `GET /api/runs/:rid/images/:name` → an image or clip created in that run. A step whose node has `makes: {kind: images|cards|video, ratio, engine, style?}` outputs `{answer, made: CardDeck}`, with the filename in `made.items[].image`. With `makes: {kind: table|choices|slides|page|files, style?}`, the output is `{answer, made: Work}` (`packages/core/src/works.ts`). An agent step with `each: true` makes a separate request for each item in the previous step's result and collects the results. If there is no list, the step fails.
- `POST /api/runs/:rid/next` body `{agent?: AgentName}` → `{packet: StepPacket}` or `{packet:null, status: Run['status'], waiting: [{node_id, status, reason?}]}`. Claims the first eligible 'ready' step (default lease 900 seconds, using the node's timeout_s). With an agent argument, return only a step assigned to that agent or to 'manual'. Otherwise, return any agent step. Add `reason: '사람 승인 대기'` to items awaiting approval. If ports are specified, include `inputs` and `outputs` arrays in `StepPacket.ports`.
- `POST /api/runs/:rid/steps/:node_id/submit` body `{lease_token, submission_id, output?, outcome?, error?}` → `{accepted: boolean, reason?, run}`. Return 409 if lease_token differs from the current lease. Reuse `submission_id` only when resending the same submission. For a new submission, use a random ID separate from the lease token. The server stores submission IDs only in the deduplication store. It also removes submission IDs from existing events. The server redacts lease tokens from submission errors and rejects outputs and decision outcomes that contain the token. An agent step must pass `validate(output_schema, output)`. A decision step without a rule must submit an outcome in outcomes. If error is present, record the failed attempt and return the step to ready if within retry_max.
- `POST /api/runs/:rid/approvals/:node_id/decide` (human only) body `{decision:'approved'|'rejected', visit, args_hash, always_allow?: boolean}` → `{run}`. Match `visit` and `args_hash` against the current pending approval within the transaction. Return 409 if either differs. `always_allow: true` is allowed when approving a command with `none` or omitted effects. Approving a command requires [identity confirmation](#identity-confirmation).
- `GET /api/flows/:id/trusted` (human only) → `{trusted: TrustedCommand[]}`. Returns `flow_id`, `node_id`, `command_hash`, `argv`, `cwd`, and `identity` for each entry. Legacy entries lack `identity`. Humans can view and revoke legacy entries too.
- `DELETE /api/flows/:id/trusted/:node_id/:command_hash` (human only) → `{ok: true}`. The trust entry no longer applies to subsequent runs.
- `POST /api/runs/:rid/steps/:node_id/confirm` (human only) body `{result:'done'|'failed', visit, note?}` → resolves a needs_check step by human decision. Check that the visit matches the current visit within the transaction. Return 409 if it differs. Runs that are already canceled or failed retain their existing run status.
- `POST /api/runs/:rid/cancel` (signed-in UI or owner)
- `POST /api/runs/:rid/auto` (signed-in UI or owner) body `{agents?: AgentName[]}` → starts automatically running steps assigned to those agents in the background via the adapters (1.4). `{started:true}`.
- Steps and commands use the Mac folder linked to the board as their working directory. If no folder is linked, use the server working directory. If the folder is missing, fail the step and record the reason. Approvals and trust include the working directory, so ask again if the folder changes.
- Whenever the run status changes, broadcast `{type:'run', run: RunDetail}` to subscribers of the same flow.

Sharing and Other Routes
- `GET|POST|DELETE /api/flows/:id/room` reads, enables, or stops sharing. Only owners may enable or stop sharing. Enabling it requires [identity confirmation](#identity-confirmation) each time, unless it is already on. Stopping sharing revokes all invitation keys for that board.
- `DELETE /api/sharing` (owner only) returns the server to private mode when no board is being shared. Return 409 if any boards are shared. Invalidate all remaining invitation keys and require open WebSockets to reconnect.
- `POST /api/flows/:id/room/members`, `DELETE /api/flows/:id/room/members/:member` (owner only) issue and revoke invitation keys. Issuing one requires [identity confirmation](#identity-confirmation) each time.
- `GET|POST /api/flows/:id/room/chat`, `POST /api/flows/:id/room/ask` handle chat and requests for model replies.
- `POST /api/node-add`, `POST /api/quick-edit` handle quick additions and edits. Requests using an invitation key return 400 with the reason if `base_rev` is missing.
- `POST /api/flows/:id/plan`, `POST /api/flows/:id/outline` support “Plan” and “Map as a structure”.
- `GET|POST /api/flows/:id/brainstorm` handles proposals in the AI tab.
- `GET|POST /api/connections`, `GET /api/engines`, `GET /api/models`, `GET /api/skills`, `GET|PUT /api/settings` handle connection checks, image engines, models, skills, and settings.
- `GET|POST /api/shelf`, `GET /api/search`, `GET /api/flows/:id/history/:item` handle board grouping, search, and item history.
- `GET /api/flows/:id/submarine`, `POST /api/flows/:id/submarine/start|stop|propose|withdraw|confirm|interrupt` handle Submarine status, starting and stopping, proposals, and confirmations. Only one window per server can enable it. With `AFLOW_SUBMARINE=0`, the routes are unavailable.
- `GET /api/submarine/voice/state`, `POST /api/submarine/voice/start|:id/audio|:id/cancel` provide on-device speech recognition on this Mac.
- `POST /api/flows/:id/submarine/talk/open|alive|say|close` handles ongoing conversation. The window that gave consent also sends the model name.
- `/api/projects`, `/api/recap` (owner only) handle Mac folder links, operating rules, and the work map.

#### Identity Confirmation

Owner only. Implemented in `packages/server/src/confirm.ts`, `touch.ts`, and `webauthn.ts`. A sign-in on the server is not enough to approve a command.

- A request that needs confirmation gets 403 with `confirm`. Without an approval device it is `{needs: 'device'}`. Otherwise it is a `ConfirmAsk` (`{id, about, until, challenge, ways}`). The UI gets an answer from a device, then sends the same request again with `X-Anthill-Confirm: <id>`.
- A question lasts 6 minutes and works once. It is bound to the sign-in, to what is approved (`about`), and to the content of the request. If any of these differ, a new question is asked.
- These ask every time: approving a command, always allowing it, preapproving a step of an automation, starting to share, issuing an invitation key, and adding or removing an approval device. Rejecting a command does not ask.
- In an automated run whose result a guest approved, preapproved steps ask the owner again. A Mac before 1.9.0 does not know this, so a guest’s result approval there gets 409. A guest’s approval also clears the preapprovals of that run that its Mac wrote down, so a Mac that goes back to a version before 1.9.0 asks again too.
- Result approvals and needs_check decisions accept a pass. The UI receives it in the `X-Anthill-Pass` response header, keeps it only in page memory, and sends it with later requests. It lasts 12 hours and ends at sign-out. Without an approval device, these do not ask.

| Request | Body | Response and conditions |
|---|---|---|
| `GET /api/confirm` | | Returns `{devices, add, open_until?, here?, passkey}`. `add` is one of `first`, `known`, or `closed`. `here` is the Mac showing this page. |
| `POST /api/confirm/asks/:id/mac`, `.../passkey` | `{device}`, or a passkey signature | The first opens a Touch ID window on the chosen Mac and waits. The window closes if the page disconnects. |
| `DELETE /api/confirm/asks/:id` | | Withdraws the question. |
| `POST /api/confirm/devices` | `{kind: 'mac'}` or `{kind: 'passkey', name}` | A Mac is enrolled through its window. A passkey gets `{creation}` and is completed with `POST /api/confirm/devices/finish`. |
| `DELETE /api/confirm/devices/:id` | | Removes the device. |

- Failures return `{error, code}`. `code` is one of `busy`, `paused`, `cancelled`, `timeout`, `tools`, `enclave`, `old`, `missing`, or `failed`.
- The server Mac can always enroll the first device. For 15 minutes after the server first starts, a Mac that was already connected can do so too. Running `anthill confirm open` on the server Mac allows one Mac or phone to be added within 15 minutes. Any other addition is confirmed with an enrolled device.
- A Mac's key is in its Secure Enclave and signs only after the person confirms. The signed text is the JSON of `ConfirmText`, and the Mac builds the window's wording from the text it is about to sign. The key handle is in `<data>/touch/key.json` and is not backed up. When a Mac enrolls again, its earlier key is kept until the server accepts the new one.
- Passkeys are created and used only on pages opened at the tailnet address. Only ES256 with user verification is accepted.
- A program running as the same macOS user can still change the code or the database. This does not stop that.

#### Sketches and Working Together

A conversation ID starts with `codex:`, `claude:`, or `grok:`. MCP and `anthill watch` send it in `X-Anthill-Talk`.

- `GET /api/flows` also returns `talks: TalkView[]` to anyone but editors. It groups the sketches that were not kept by conversation. `folded` is true for a group that was not opened for 30 days.
- `POST /api/sketches/:flow/keep` `{project_id?}` turns a sketch into an ordinary board. Adding it to a project, pinning it, or linking it from an ordinary board does the same. Until then, runs, automations, sharing, and folder links return 409.
- `DELETE /api/talks/:id?pages=<board ID,...>` deletes only the sketches of that conversation listed in `pages`. Without `pages` it returns 400. Kept boards stay.
- `POST /api/follow` `{flow_id}` and `DELETE /api/follow` turn working together on or off for the calling conversation. A conversation follows one board at a time.
- `DELETE /api/flows/:id/followers/:talk` is “stop” in the UI.
- `GET|POST /api/offers` `{on}` sets whether conversations offer to draw. On by default.

### 1.3 Runner Rules (Enforced by the Server)

- Use the original document in snapshots that are stored or returned. Build the execution graph with `executableDoc`. Before flattening, exclude edges of `exec=false` types and edges connected to a `note`. Validation still warns about `note` connections in the original document.
- Resolve the effective port using the explicit port ID first. If omitted, use the first port in the corresponding list or the default port. For edges leaving a decision or approval node, `edge.when` takes precedence. If the edge condition is omitted or an empty string, inherit `when` from the source output port. Validation warns about `when` on output ports of other node kinds, and execution ignores it.
- Flatten nested groups from the inside out. Combine every external incoming edge with every internal entry edge at the same input port. At output ports, combine every internal exit edge with every external outgoing edge at the same port. On the inside of a group, input ports are edge sources and output ports are edge targets.
- Form the ID of a flattened edge as `precedingEdgeID~followingEdgeID`. Use the preceding edge's source node, source port, and effective condition, and the following edge's target node and target port. Remove groups and the original edges touching their boundaries. If flattening leaves two or more edges entering an internal entry point, preserve its existing join setting. If it has none, use the group's `join` or `any`. Coordinates have no effect on execution.
- Validation checks group membership, ports, and gate structure in the original document, as well as flattened execution paths. An execution edge on one side of a group port requires an execution edge on the opposite side. Exclude descriptive edges from checks for group boundaries, port IDs, and open group ports. Report an error on a flattened edge against the first original edge that makes it up.
- Identify steps by `(node_id, visit)`. Steps and pending joins record the source step and edge for actual arrivals in `from`. The start step's `from` is an empty array.
- Follow outgoing execution edges when a node completes. Decisions and approvals follow only edges whose effective `when` matches the outcome. Other nodes follow all outgoing execution edges.
- A back edge can start a new visit to a completed target under either of two conditions. Start a new visit if tracing back through the source step's `from` reaches the target's current visit, including self-loops. Also start a new visit if the edge has an effective `when` and the target can reach the edge's source node in the static execution graph. An inherited port `when` also qualifies. For legacy records without provenance, use the static back-edge check.
- Record late or duplicate arrivals in `arrival_ignored` events. Include `edge`, `source`, `target`, and `reason` (`late` or `duplicate`) in the payload, along with the effective `when` if present. Fail the run if the new visit exceeds `max_visits` (default 1).
- When a revisit replaces a previous path, close unfinished causal descendants as `superseded`. Also remove that path's recorded arrivals from pending joins. Branches already resumed by the new iteration continue to run. A submission with a superseded lease returns 409 and records `step_superseded_submit`. Request cancellation of running commands and follow the existing ledger and result confirmation procedures.
- The `from` for an `any` join records only the first arrival. If another arrival occurs while the same visit is pending or running, record it in `arrival_ignored` as `duplicate`. An `all` join counts only arrivals from source nodes recorded in the current pending join. Wait for an input that has not arrived if an active step or another pending join can still reach it without going through the target join. Recheck pending joins whenever a step finishes. If a join remains pending with no active steps, record `join_deadlock` and fail the run.
- Behavior by kind
  - For agent steps, set the status to ready for an agent to process via next/submit.
  - For decision steps with a rule, the server immediately computes the outcome with `evalRule`. If no edge matches the outcome, the run becomes failed. Without a rule, the agent submits an outcome as it would for an agent step.
  - For approval steps, set the status to waiting_approval. args is an object of values at the show paths, {path: value}. Set args_hash = sha256(JSON.stringify(args)). A human decision sets outcome='approved'|'rejected'.
  - For task steps, substitute inputs with `renderTemplate` and resolve the executable to an absolute path using cwd or PATH. Record `argv`, `cwd`, and `identity` in the approval `args`. `identity.cwd_realpath` is the actual working directory. `identity.executable` contains the executable's `realpath` and content `sha256`. If the executable is an interpreter (such as sh, bash, zsh, python, node, ruby, or perl) and its first non-option argument is a regular file relative to cwd, `identity.files` contains that script's argument index, `realpath`, and content `sha256`. Exclude other file arguments because they may refer to output files modified by the command. `args_hash` is the SHA-256 of the full args JSON.
  - Immediately before execution, verify that the stored current visit can still run. Release external action reservations for superseded visits or visits whose run has ended with `effect_released`. Recompute the identity of the current files and working directory. If any value changed or a target cannot be read, record `command_identity_changed` and obtain fresh approval. Execute commands that pass using the verified path, actual cwd, and `shell:false`. Task output is `{stdout,stderr,code}`.
  - Trusted commands apply only to commands with `effects='none'` or omitted effects. Use `command_hash=sha256(JSON.stringify([argv,cwd,identity]))`. Selecting “Always allow this command” stores `(flow_id, node_id, command_hash)`. Future commands that match all three values execute immediately. Legacy trust entries and pending approvals require fresh approval.
  - File checks cover regular files passed directly. Shell `-c`, inline Node or Python code, and indirect execution through npm or make can depend on other files or settings. Local files can also change immediately after checking or while the program opens them.
  - External actions with `effects='external'` require human approval for every visit. On a revisit in a run containing steps without provenance, invalidate approvals for unfinished external actions and request approval again with `requires_reapproval`. Immediately before execution, record `key=run:node:visit` as reserved in the effects ledger. Release the reservation if the process does not start. If an action that already started fails or is superseded by a retry, set the ledger entry to unknown and the step to needs_check.
  - Ledger transitions allow new keys only in reserved. reserved may become done, unknown, or released. released returns to reserved on retry. unknown becomes done when a human confirms the result. done is final and preserves the recorded result.
  - Server recovery changes reserved external actions to unknown in the ledger and sends their steps to needs_check. Also send all commands left running by the previous server to needs_check. A human determines whether each completed or failed.
  - For gate steps, run `or` as `join='any'` and `and` as `join='all'`. Mark done as soon as the join condition is met and follow all outgoing edges.
  - For end steps, mark done on arrival. If all active steps finish and at least one end node is done, the run becomes completed. If no steps can proceed and no end was reached, it becomes failed.
- Return claimed agent steps with expired leases to ready on the next `next` call, preserving attempt.
- The inputs context is `{inputs: run.inputs, steps: {<node_id>: {output, outcome}}}`, using the latest visit values for each node.
- Record all transitions in run_events (types include step_ready, step_claimed, step_submitted, step_rejected, step_done, approval_requested, approval_decided, approval_trusted, command_identity_changed, effect_reserved, effect_released, effect_done, effect_unknown, step_needs_check, run_completed, run_failed).

### 1.4 Agent Adapters (Push Mode, packages/server/src/adapters)

The common interface is `runAgent(packet: StepPacket, opts:{cwd, timeoutMs}) => Promise<{output?: unknown, outcome?: string, error?: string, raw: string}>`.
The prompt gives the step title, instructions, inputs (JSON), port definitions (if present), and output schema in Korean and requires JSON-only output. The result schema is output_schema for agent steps and `{outcome: enum}` for decision steps. Convert it with `toStrictSchema` and write it to a temporary file.

The step packet carries the `model` and `effort` stored on the node. The prompt directs the agent to read the specified skills' `SKILL.md` files first. When a model is specified, Codex receives `--model` and the OpenCodex provider configuration. If OpenCodex does not respond, pass OpenAI models without the provider configuration and return an error without running other models. Use an installed `opencodex-catalog.json` if present. Pass the reasoning effort as `model_reasoning_effort`. Claude Code uses `--model` and `--effort`. Grok uses `--model` and `--reasoning-effort`. Pass the OpenCodex provider configuration only when `gateway` is `opencodex`.
- For codex, run `codex exec --skip-git-repo-check --sandbox read-only --output-schema <schema.json> -o <out.txt> -C <cwd> -` (prompt on stdin). Parse out.txt as JSON.
- For claude, run `claude -p --output-format json --json-schema <schema string> --disallowedTools <tools_deny and Bash,Write,Edit> ` (prompt on stdin). Use the structured output field in the result JSON. Prefer `structured_output` and otherwise parse the `result` string as JSON.
- Manual steps have no automatic execution. A human or MCP agent handles the step.
- The default child process environment is `PATH`, `HOME`, `LANG`, `TMPDIR`, `USER`, and `SHELL`. Add the adapter allowlist of authentication and configuration variables for the CLI. Keep the allowlist in `packages/server/src/adapters/index.ts`.
- Adapter unit tests do not invoke the actual CLI. Allow the executable path to be injected and test with a fake script.

The flow assistant runs the CLI in an empty temporary working directory. Codex runs in a `read-only` sandbox with user settings, shell access, web search, MCP, and similar features disabled. Claude Code runs with `--tools ''` and an empty MCP configuration.

The default time limit, including the retry, is 240 seconds. On graceful server shutdown, cancel in-progress CLI requests. Record CLI requests left by a forced shutdown as errors on restart.

The CLI response schema is `{reply, summary, questions, ops_json}`. `ops_json` is a JSON string containing `Op[]`. The server validates operations against the document included in the prompt and records the lint result and `base_rev`. Retry once on parsing, application, or validation errors. If the retry fails, record the saved initial proposal or the error.

If an operation to apply conflicts with a change to the same field or a deletion of the target since `base_rev`, return 409 with a `stale` proposal. Preserve changes to other fields and apply the proposal to the current document.

The prompt includes Korean instructions, operation examples, the current document and lint result, up to 20 recent conversation messages, and the current answer. Omit styles and coordinates from the document. Keep node bodies, edge descriptions, ports, groups, `parent`, and `order`. `draft` creates a draft proposal and any required questions. `tidy` asks about ambiguities first and uses the answers to prepare a cleanup proposal. `chat` answers questions or proposes the requested edits.

### 1.5 WebSocket (/ws)

- The first client message `{type:'hello', flow_id, actor, token?}` receives `{type:'snapshot', doc, threads, assistant}` from the server. `assistant` contains the conversation for that flow. The client then receives broadcasts for the same flow.
- `{type:'ops', ops, client_seq}` is handled like HTTP ops. Check the sign-in token once, in `hello`. Broadcast success with `client_seq`. Send `ops_rejected` to the sender on failure.
- When a linked source changes or is deleted, broadcast `{type:'links_changed'}`. Send it to boards that link to the source indirectly as well. Omit the source ID. The editor's `GET /api/flows/:id/room` response reports only whether the link contains work, via `linked_work`.
- When an assistant message is added or changes, broadcast the affected message in `{type:'assistant', messages}`. Broadcast an empty array when the conversation is cleared.
- Broadcast `{type:'machines_changed'}` when an added Mac comes online or goes offline, or its board assignments change.
- An added Mac connects to `/machine` with `Authorization: Bearer <key>`. Return 401 for an unknown key, 403 if connection is disallowed, or 503 if the key lookup temporarily fails. Messages use `FromMachine` and `ToMachine` from `packages/core/src/machines.ts`. The receiving Mac waits for the server's `kept` acknowledgment before starting the first step.
- A conversation that follows a board starts with `{type:'hello', flow_id, actor, observer: true, follow: true, talk, rev?, visit?}`. The server numbers each stay of a conversation at a board and sends the number as `visit` in `snapshot`. When the conversation reconnects with the last board, `rev`, and `visit` it saw, it gets the later edits and who made them as `{type:'missed', edits}`, 500 at a time, followed by `snapshot`. It answers a `snapshot` with `{type:'seen', visit}`, and the server drops the earlier stays. The server keeps no more than the last ten stays that the conversation has not seen. The conversation sends `{type:'told', flow_id}` after telling the person.
- Screens learn who follows a board from `{type:'followers', followers}`. The conversation gets `{type:'follow_moved', flow_id}` when it moves to another sketch and `{type:'follow_ended'}` when it is told to stop. If it moved while disconnected, it first gets the edits made before it left the earlier board. Then, for each sketch in order, it gets `follow_moved`, the `snapshot` from when it came there, `missed`, and the `snapshot` from when it left or the current one. If it was told to stop while disconnected, it is told when it reconnects.
- `from` in an `ops` broadcast is one of `screen`, `guest`, or `program`. `talk` is the conversation that made the edit. Editors receive neither. The receiver uses `packages/core/src/flowChange.ts` to pick out the edits that change meaning.
- `{type:'presence', cursor, selection}` → broadcast `{type:'presence', actor, color, cursor, selection}` to other subscribers. Send `left` on disconnect.

## 2. Web Editor (packages/web)

- Vite + React 19 + @xyflow/react 13 + @dagrejs/dagre. The dev server proxies /api and /ws to http://127.0.0.1:4848. Set `AFLOW_DEV_ORIGIN=http://localhost:5173` on the app server and run Vite at the same address. Build dist with `npm run build`.
- UI text follows the app language. The Korean source text is in the code and its translations are in `packages/core/src/locales/`. The user is a non-developer.
- The layout has a flow list with a “New board” button on the left, a canvas in the center, and a tabbed panel (Properties | Comments | Run) on the right. The top bar shows the editable flow title, a validation badge (“Errors n · Warnings n”, clickable to show the list and highlight the relevant nodes), the “Auto layout” button, the LR/TB direction, and connected people and agents.
- Canvas
  - Node colors and shapes follow the theme and individual styles. Agent nodes show their assignees. External actions show warnings.
  - Display edge names, with a condition next to the name when `when` is set. Edges leaving approval steps show `approved` as “On approval” and `rejected` as “On rejection”. Double-click an edge or select it and press F2 to edit its name (`label`) and meaning (`description`) in place.
  - With the canvas focused and a node selected, Tab adds a child node, creates an outgoing edge from the selected node, sets parent, and immediately opens title editing. Enter adds a sibling with the same parent and an edge from that parent. Delete/Backspace deletes the node. F2 or double-click edits the title. Cmd+L runs “Auto layout”. On an empty canvas, Enter adds a root node.
  - Dragging to connect nodes sends edge.add. Dragging a node sends node.update{x,y,pinned:true} once, at the end of the drag.
  - Auto layout uses dagre with edges from the parent tree as the basis and adds the remaining edges to the graph. Update coordinates only for unpinned nodes, using 1 batch of node.update operations.
  - Nodes and edges with comments show a speech-bubble badge with the number of open threads.
  - When an active run is selected, color node borders by step status (ready blue, claimed flashing purple, waiting_approval orange, done green, failed red, needs_check thick red).
  - Show other participants' cursors and selections with name tags and colors.
  - Selecting a thread proposal shows a translucent preview of the `applyOps` result (additions in green, deletions outlined with a dashed red line, changes in yellow).
- The Properties tab shows the selected node's type, title, instructions, assigned agent, output schema (validated JSON text), allowed and blocked tools, retries, timeout, command (one argv entry per line), external action flag, decision rule, outcomes, join mode, maximum visits, and fields shown for approval. Selecting an edge shows its name, condition, and meaning. Send changes immediately as node.update/edge.update with a 400ms input debounce.
- The Comments tab shows threads for the selection, controls for starting a thread (default assignee '@agent') and replying, and status badges. For proposed threads, show a summary, validation results, an operation list with checkboxes, and [Preview] [Apply selection] [Reject]. Apply, reject, and resolve from a signed-in UI.
- The Run tab shows JSON inputs and [Run started], the run list, and a step table for the selected run (node, visit, status, assignee, and output summary). Pending approval cards show [Approve] [Reject]. For commands, they also show argv, actual cwd, file paths and hashes, and the scope of the checks. Show an [Always allow this command] checkbox for `none` commands and a human-only trusted command list with [Revoke permission]. For needs_check, show a confirmation card with the visit number and [Mark as complete] [Mark as failed] regardless of run status. Include the [Automatic execution: select codex/claude] button and the event log.
- Receive state over WebSocket. Apply operations optimistically in the client, then confirm via the server broadcast. Resynchronizing a snapshot by server rev is sufficient. Reconnect after a disconnect and fetch the snapshot again.
- For personal boards, use the server's `viewer.desktop` to determine editability. Use `viewer.account.owner` to gate owner-only actions.
- Read the actor name from localStorage('aflow.actor'), defaulting to "나".

## 3. MCP Server (packages/mcp, Written by the Orchestrator)

The stdio MCP server calls the HTTP API without a sign-in token. `list_themes` returns theme IDs, names, categories, and whether each is dark. Set the actor with the `AFLOW_ACTOR` environment variable (for example, codex). `run_start` and `run_submit_step` report pending approval in `wait_reason`. `run_next_step` and `run_status` report “사람 승인 대기” in `reason` for items awaiting approval. The agent waits or notifies the user. Make approval decisions and manage the trust list through the human-only HTTP API.

`flow_focus(flow_id?)` returns the flow open in the browser and the selection. `flow_get` includes the document revision and the nodes' `model`, `effort`, and `skills`. To edit directly, call `flow_edit(flow_id, ops, base_rev?)`. `flow_apply_ops` behaves the same way. To submit a proposed edit for review, use `thread_propose` on an open comment thread.

There are 24 tools. `follow: true` in `board_sync` turns working together on and returns the command the conversation runs (`follow.run`). `sketch` and `summary` in `flow_create` make a sketch. `flow_list` adds `sketch: {talk, mine}` to sketches. The conversation ID is read from the environment and request metadata each program provides. It is never made up.

Claude Code and Grok read the output of `anthill watch` and start talking. For Codex, MCP sends the notice with `codex queue`. A notice holds only the board ID, the revision, and the IDs of what changed. Edits are gathered until 5 seconds after the last one, or for up to 1 minute while they continue. Edits that were undone, that only change position, size, color, or folding, or that a program made are not announced. This is unavailable on a server with sharing enabled.

Query pending manual requests immediately with `assistant_pending(flow_id?)`. In listen mode, call `assistant_wait(flow_id?, timeout_s?)` repeatedly. The default wait is 45 seconds and the maximum is 600 seconds. Reply to the web chat with `assistant_reply(flow_id, message_id, body, questions?, ops?, summary?, base_rev?)`. When submitting a proposal, send the `doc.flow.rev` of the document you read as `base_rev`. Read the conversation and progress with `assistant_read(flow_id)`.

### 3.1 The anthill Command (packages/cli)

Run through `bin/anthill`. `setup` registers MCP and the skill with Codex, Claude Code, and Grok Build (`--host`, `--dry-run`, `--remove`). `doctor` only reads. `open [board ID]` opens the UI. `confirm open` allows an approval device to be added on the server Mac for 15 minutes. `watch` prints one line per change to a followed board. The code that reads and writes registrations is shared with the server in `packages/server/src/hosts.ts`.

## 4. Completion Criteria

- `npm test` (core, server, web, mcp, and cli), `npm run typecheck`, and `npm run build` pass.
- For the E2E check, use a server on a temporary port and stdio MCP. Run the example flow through next/submit → automatic decision → pending approval → human approval → task (echo) → completed. The rejection path reaches completed without executing register.
