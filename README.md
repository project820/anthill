# Anthill

![English](docs/images/languages/en-on.svg) [![한국어](docs/images/languages/ko.svg)](docs/i18n/ko.md) [![日本語](docs/images/languages/ja.svg)](docs/i18n/ja.md) [![简体中文](docs/images/languages/zh-Hans.svg)](docs/i18n/zh-Hans.md) [![繁體中文](docs/images/languages/zh-Hant.svg)](docs/i18n/zh-Hant.md) [![Español](docs/images/languages/es.svg)](docs/i18n/es.md) [![Français](docs/images/languages/fr.svg)](docs/i18n/fr.md)

**Draw a workflow, edit it by voice, and run it on your Mac.** Anthill is a whiteboard where you connect ideas as nodes and have Codex, Claude Code, or Grok work through the steps in the order you draw.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/en/submarine-demo-dark.webp">
  <img src="docs/images/en/submarine-demo-light.webp" alt="Submarine previews a Check deposit node after Check stock, then saves the change when the user says “Save it”.">
</picture>

*This demo uses scripted requests and responses.*

[Latest release 1.9.0](#latest-release-190) · [What you can do](#what-you-can-do) · [Quick start](#quick-start) · [Submarine](#submarine) · [Work on a board with a chat](#work-on-a-board-with-a-chat) · [Run on another Mac](#run-boards-on-another-mac) · [Start Anthill](#start-anthill) · [Sign in](#sign-in)

## Latest release 1.9.0
<!-- section: 최신 릴리스 1.9.0 -->

Codex, Claude Code, and Grok can draw diagrams in Anthill and discuss them with you as you look at the same board. To run a computer command, the owner confirms their identity with a fingerprint or a phone.

![Conversation sketches screen. The list on the left groups sketches by chat. Use the top bar to turn pages or keep a sketch.](docs/images/en/v1.9.0-sketchbook.jpg)

- **The chat offers to draw a diagram.** When a discussion involves several branches or steps, the chat can draw them in Anthill. Each chat’s sketches are grouped together.
- **The chat responds when you edit the board.** Change a connection or step and the chat explains what that means and asks whether to proceed.
- **Confirm your identity each time you approve a command.** Use Touch ID on a Mac or a passkey on your phone.
- **Connect in one click.** Register the tools and skill together for Codex, Claude Code, and Grok Build. In Terminal, use `anthill setup`.
- **Update the other Macs that run your boards.** Older versions cannot show the Touch ID prompt.

[Full 1.9.0 release notes](docs/i18n/en/releases/v1.9.0.md) · [All releases](https://github.com/project820/anthill/releases)

## What you can do
<!-- section: 제품 소개 -->

### Edit a board by speaking and pointing
<!-- section: 말하고 가리켜 보드를 고친다 -->

Turn on **Submarine** and say “Add ‘Check deposit’ after ‘Check stock’.” You can also point at a node with your mouse and say “here” to pick it. Review the proposed change, then say “Save it” or select **Confirm**.

![Submarine previews the new Check deposit node, with Cancel and Confirm below the board.](packages/web/src/intro/en/submarine.webp)

*Screenshot from Anthill using a sample board and scripted responses.*

### Run the workflow you drew
<!-- section: 그린 순서대로 실행한다 -->

Use Tab and Enter to add and connect steps. Describe the result you want and let AI suggest steps and assignees. Assign each step to an agent or a person.

Anthill follows the execution paths you draw. It pauses at approval steps for a decision and runs computer commands after the owner confirms their identity and approves them.

![A workflow that drafts a bookstore listing has reached a review step and is waiting for approval.](packages/web/src/intro/en/run.webp)

### Look at the same diagram as the chat
<!-- section: 대화와 같은 그림을 본다 -->

When a diagram would help in a conversation with Codex, Claude Code, or Grok, the chat can draw it on a board for you. If you change a connection, the chat explains what the change means and asks what to do next. See [Work on a board with a chat](#work-on-a-board-with-a-chat).

### Start a workflow automatically
<!-- section: 정한 때에 알아서 실행한다 -->

Choose a trigger and a board, and Anthill runs it automatically. If a step needs approval, Anthill pauses and notifies your phone and Mac. See [Automations](#automations) for setup.

![Six automations show a trigger, board, and result. Icons and colors distinguish awaiting approval, failed, running, and completed states.](docs/images/en/automation.webp)

*Screenshot from Anthill using a sample board and scripted responses.*

### Choose your outputs and appearance
<!-- section: 결과물과 보드 모양을 고른다 -->

Choose an output type for each step.

- **Write text and create tables.** Export tables to Excel.
- **Build slides and web pages.** Save slides as PPT and web pages as HTML.
- **Create images, cards, or video.**

Open **Style** to choose a theme or skin. You can also change node shapes and connection styles.

<img src="packages/web/src/skins/en/blueprint.jpg" width="280" alt="Blueprint skin"> <img src="packages/web/src/skins/en/editorial.jpg" width="280" alt="Editorial skin">

## Quick start
<!-- section: 빠른 시작 -->

You need macOS and Node 22.13 or later. Clone this repository and open Terminal in the repository root. Install the dependencies, build the web app, and set it to start at login.

```sh
npm install
npm run build
bin/aflow-deploy
```

Open [http://127.0.0.1:4848](http://127.0.0.1:4848/) and [sign in](#sign-in). Anthill starts automatically whenever you log in to your Mac. You can also open the [in-app introduction](http://127.0.0.1:4848/intro.html) or [start Anthill from Terminal](#start-anthill).

If you have no boards yet, **New board** opens after you sign in. Enter a topic or choose an example.

Set up and sign in to at least one of Codex, Claude Code, or Grok for AI features. The default Submarine service requires a Claude Code login.

| Preference | Where to set it |
|---|---|
| **App language** | Use the selector on the sign-in screen or in **New board**, or open **Settings**. Change **App language** on the first tab, **Appearance & language**. The interface switches immediately. |
| **Voice input** | Open **Settings → Appearance & language → Voice input**. Choose **Follow app language** or select a speech region. This choice controls what you speak to Submarine. |

Anthill offers seven display options across six languages, with Simplified and Traditional Chinese as separate options. A new browser starts with its first supported preferred language, with English as the fallback. A browser with earlier Anthill activity and no saved language preference starts in Korean.

Preferences are saved per browser. Changing **App language** preserves existing board text and any explicitly selected speech region. AI replies and new node labels use the app language by default, even when you speak another language. You can request a different output language or specify a node name. Quotes, code, identifiers, numbers, and units keep their original values.

## Submarine
<!-- section: 서브마린 -->

Select **Submarine** above the board. On first use, review what will be sent and where. Give consent before using Submarine with the configured AI model.

| What you want to do | How |
|---|---|
| Edit | Say what to change and where. Add, remove, or move nodes and edges. You can also rename nodes, edit their text, or arrange them. |
| Point | The pointer becomes a wand. Click, circle, or wiggle over a node while saying “here.” |
| Save an edit | Review the preview. Say “Save it” or select **Confirm**. Say the explicit save command when speaking English. |
| Discard a proposal | Say “Cancel” or select **Cancel**. |
| Undo | Say “Undo it” or choose **Undo last change**. |
| Stop | Press Space to stop the current action and turn off the microphone. Say “Stop” to stop the action and keep listening. |
| Type | Use the input in the **AI** tab on the right. |
| Revoke consent | Use **Revoke consent** in the **AI** tab. This also turns off Submarine. |

| Data | Where it goes |
|---|---|
| Voice audio | The Mac running Anthill transcribes audio locally. Submarine can send the transcript to the AI model after you consent. |
| Board text, connections, layout, pointed targets, and recent conversations from Submarine and the **AI** tab | With your consent, the default setup sends this context to Anthropic's Claude Sonnet 5.6 using the account signed in to Claude Code on this Mac. |
| Submarine requests and replies | They appear in the **AI** tab. A subsequent request from that tab can include them in the conversation sent to its selected model. |
| Collapsed group content and exchanges from before the group was collapsed | Submarine leaves this context out. A direct request from the **AI** tab can include collapsed content. Data sent before collapse cannot be recalled. |

**Voice requirements.** Use macOS 26 or later, Xcode Command Line Tools, and the macOS speech model for the selected **Voice input** region. Allow microphone access when your browser asks. If you denied access, check the site's microphone permission and the browser's access under **System Settings → Privacy & Security → Microphone**.

| App language | Speech region with **Follow app language** |
|---|---|
| Korean | `ko-KR` |
| English | `en-US` |
| Japanese | `ja-JP` |
| Simplified Chinese | `zh-CN` |
| Traditional Chinese | `zh-TW`, or `zh-HK` when the browser prefers Hong Kong |
| Spanish | `es-ES` |
| French | `fr-FR` |

**Model setup.** Anthill checks the selected Apple speech model on the server Mac, including when another Mac runs the board. If the model is missing, open **Installation options** in **New board** or **Settings → Appearance & language**. A signed-in [owner](#sign-in) checks the server Mac and speech region, then selects **Install** to authorize the download. Installation and consent to send text to the AI model are separate. Anthill uses a model that is already installed. If installation is unavailable or fails, or you choose **Later** in **New board**, you can type in the **AI** tab. Use **Check again** where available. Optional Northpole processing is for Korean speech only.

**Recognition coverage.** The table lists the eight Apple speech regions Anthill offers. A test Mac running macOS 27.3.1 listed all six speech languages and had only `ko-KR` installed when checked. Availability and quality vary by Mac, region, and speaker. Live recognition and gesture timing across regions have yet to be verified.

**Speech reservations.** macOS sets the reservation limit. The test Mac reported a limit of five. That check did not establish how many models can be installed at once. At the limit, Anthill can offer only reservations it acquired since this server process started. Under **Anthill reservation to release**, select one, choose **Review reservation**, and verify the server Mac and model. The signed-in [owner](#sign-in) selects **Release reservation**. The released model may need to be downloaded again later. To install the requested model, review and accept that download separately.

**Board access.** Board sharing disables Submarine and speech model installation. While Submarine is on, Codex and Claude Code conversations have read-only access to that board. Use the board controls to run a board, assign agents, create groups, or change colors and shapes.

**Server switch.** Start the server with `AFLOW_SUBMARINE=0` to hide Submarine. For an automatic start, put the setting in `EnvironmentVariables` in `~/Library/LaunchAgents/com.local.agentic-flow.plist`. Run `launchctl bootout gui/$(id -u)/com.local.agentic-flow`, then `bin/aflow-deploy`. Use the same procedure for the other settings listed under [Start Anthill](#start-anthill).

## Build and run on one board
<!-- section: 보드 하나로 생각하고 실행하기 -->

In **New board**, enter a topic to start with a blank board or pick a template. Map out ideas, connect them, and run the same board when you are ready.

| Task | Control |
|---|---|
| Add nodes | Press Tab for a child or Enter for a sibling. Double-click empty canvas space to place a node there. |
| Add inputs or outputs | Select a node. Choose **Add input** or **Add output** and enter a name. Double-click the name to change it. |
| Define inputs or outputs | In **Properties**, open the input or output section. Enter each name, description, and value type. Drag to reorder ports. Deleting a port moves its connection to the adjacent port. |
| Name a connection | Double-click the connection to open **Name** and **Meaning** on the canvas. You can also select it and press F2 or choose **Name the connection** from its context menu. Enter or a click outside saves. Esc cancels. People and AI both read the meaning. |
| Adjust edges | Drag either endpoint to reconnect it. Drag the handle toward a nearby gap between nodes to reroute the edge. Right-click the handle to restore automatic routing. |
| Group nodes | Drag with the left mouse button to select several nodes, then press ⌘G. Groups can have inputs and outputs. |
| Pin a position | Select the pin on a node or group. Layout changes and new neighbors leave it in place. Pinned nodes inside a group move with their group. |
| Tidy the layout | Use **Arrange** (⌘L) to arrange the selected diagram or the whole board. |
| Explore an idea | In the **AI** tab, expand, evaluate, or narrow your selection. Use **Draw** to view long text alongside its structure. |
| Run | In **Run**, describe your goal and select **Plan**. You can also assign each step yourself and select **Run**. Anthill adds the start and end automatically. |

Right-click to open a context menu. An edge menu offers **Confirmed** (solid), **Candidate** (dashed), and **Reference** (dotted). Drag with the middle mouse button to pan.

Approval paths show **On approval** or **On rejection**. Change the condition in **Properties**. The stored values remain `approved` and `rejected`. **Connection name** edits the name in **Properties**. Use **Add comment** to leave a separate comment. If someone changes the same field while you edit, Anthill shows the current value before you overwrite it.

Earlier workflow boards open in the same editor with their nodes and edges intact. [Node model](docs/i18n/en/node-model.md).

If you select a node or edge before asking a question, Anthill records the selection and its revision. For an edge, it records both endpoints too. Pin the selection to focus the conversation. The model also receives the board and recent messages.

The pinned target stays selected for the conversation when you click elsewhere. Use **Switch to current selection** or **Unlink** to change that focus. Use **Select again** to return to the target of an earlier reply.

Use **Record a question or decision** in **Properties**. The question appears on the left. After you record a decision, you can review it again when related evidence changes. Recording a decision grants no execution permission.

The background follows the system's light or dark mode by default. Anthill keeps colors and themes you specify. To return to automatic mode, click empty canvas space, then choose **Style → Theme → Follow system**.

Use `npm run lab` for a separate development board with mock data on port 4957. The standard `npm start` opens your personal boards on this computer.

## Automations
<!-- section: 자동화 -->

Open **Automations** in the sidebar and select **New automation**. You can also select **Automate this board** in a board's **Run** tab to open the form with that board selected. Choose a **Trigger** and the **Board to run**, then select **Create and enable**.

| Trigger | Behavior |
|---|---|
| At a scheduled time | Choose daily, weekdays, selected weekdays, monthly, hourly, every few minutes, or once. Anthill shows the next scheduled run. |
| When a new file arrives in a folder | Anthill passes files that arrive after you enable the automation. A file is ready after 10 seconds without changes. Existing, hidden, and in-progress downloads are skipped. An existing empty file counts as new when it receives content. Only the signed-in [owner](#sign-in) can choose a folder. |
| When another board finishes | The next board receives the previous board's final result. If several runs have finished, Anthill uses the most recent completion. A **Skipped** result does not start the next board. Cycles between boards are unavailable. |

A branch follows the path whose condition matches. A path with nothing to do ends as **Skipped**.

The flow view shows the trigger, board, and outcome in one row. The list view shows the next run and the last eight results in a table. Anthill remembers your view on each device.

With multiple Macs, Automations also shows the Mac assigned to each board and whether it is offline. A scheduled run on an offline Mac shows **Waiting to start**. [Run boards on another Mac](#run-boards-on-another-mac).

| Status | Meaning |
|---|---|
| Running | A blue dot pulses. The current step number is visible. |
| Awaiting approval | A person must review the step before it continues. Select **Review** to see the details, then choose **Approve** or **Reject**. |
| Failed | Anthill shows the reason. After fixing it, select **Run again** to reuse the files or prior board result from that run. |
| Completed | The board ran to the end. |
| Skipped | The run had nothing to do or the preceding run was still active. |
| Stopped | A person stopped the run. |

- **Missed schedules.** If the Mac was asleep or off, Anthill catches up once when it is back. If several runs were missed, it records the latest scheduled time.
- **Overlapping runs.** A scheduled run is skipped while an automation for the same board is still running. Anthill records the reason. It queues new files for the next run and passes up to 20 files at once. To process an edited file again, put it in the folder with a new name.
- **Files received while offline.** After the Mac wakes or Anthill restarts, it waits another 10 seconds before sending files that arrived while it was away. This gives incomplete writes time to finish.
- **Interrupted runs.** Anthill resumes when it returns. It restarts the interrupted AI step from the beginning. If a command was in progress, it asks you to verify the outcome before continuing. Two interruptions of the same AI step stop the run with an explanation.
- **Trigger limit.** After 20 starts in one hour from file arrivals or other boards, the automation turns itself off and sends a notification. Manual starts are excluded. This prevents loops when a board writes into the folder it watches.
- **Deleting an automation.** Anthill also clears that automation's pre-approvals. A board that is already running keeps going. Stop that run from the board.

A command can use an input file from a watched folder. Use the snapshot to run against the content Anthill received, even if the original changes later.

| Command value | Contents |
|---|---|
| `{{inputs.file}}`, `{{inputs.files}}` | Paths to copies with the original contents at arrival. Moving or editing the copies leaves the source files intact. |
| `{{inputs.original}}`, `{{inputs.originals}}` | Paths to source files in the watched folder. Use these to move processed originals to another folder. |

**Output language.** A new automation defaults to the app language selected when you create it. Change **Output language** in that automation to affect its next run. Existing automations without a saved language use Korean. A run keeps the language it started with through approval or a restart. Changing **App language** preserves the automation's language, schedule, and trigger.

### Pre-approve steps
<!-- section: 미리 허용 -->

Approval and command steps pause during an automated run too. Expand the automation and open **Steps requiring approval**. Select **Pre-approve** for a step and review the command, working folder, checked files, and what runs afterward. Only the signed-in [owner](#sign-in) can turn on pre-approval. They must [confirm their identity](#approval-devices) each time.

A command saved with **Always allow this command** on the board can also run from an automation.

A pre-approval applies to the reviewed action in that automation. Anthill flags steps that send data outside the Mac.

- **Changes that invalidate approval.** Changes to the command, script, or working folder require another review. For approval steps, changes on the approved path up to the next approval also require review. Changes on the rejected path do not invalidate that approval.
- **Restoring a previously approved version.** Anthill identifies the change that invalidated the approval. Restoring the approved contents restores the permission. Use **Clear previous approval** to make Anthill ask again.
- Changing an automation’s inputs, trigger type, watched folder, or watched board clears all its pre-approvals. This also applies to runs already in progress. Changing only the time or recurrence keeps the approvals in place.
- If a guest approves a result in a run, Anthill asks the owner again even for pre-approved steps.
- **Dynamic commands.** Pre-approval is unavailable when the executable or option names change on each run.
- **Values that look like flags or files.** Anthill asks again when a substituted value begins with `-` or refers to a file such as `@name`.
- **Language changes.** Changing the output language preserves unrelated approvals. A change to the authorized action or external data requires review.

Anthill checks the program and script it will run. The check does not cover other files loaded by that script.

### Get notifications
<!-- section: 알림 받기 -->

In **Automations → Notifications**, turn on **Notifications on this device** and allow notifications when the browser asks. Alerts cover approval requests and problems. Turn on **Completion alerts** separately for each automation. Open a notification to expand the relevant automation.

If delivery fails because of the network, Anthill retries for four hours. It sends the latest update if the status changes in the meantime. It drops the alert if the issue is resolved or the board is deleted.

| Device | Setup |
|---|---|
| Mac | Open Anthill in a browser such as Safari, Chrome, or Firefox and enable notifications. |
| iPhone or iPad | Use iOS or iPadOS 16.4 or later. In Safari, select **Share → Add to Home Screen**. Open Anthill from the Home Screen and enable notifications there. |
| Other devices | Open Anthill at its HTTPS address through Tailscale. |

Notifications pass through push servers operated by Apple, Google, Mozilla, or Microsoft. The server Mac encrypts the board name and status. The receiving device decrypts them.

Notification messages use the last app language registered by the receiving device. A language change updates that device's registration. Older registrations without a language use Korean until updated. Board names keep their original spelling in notifications.

## Run boards on another Mac
<!-- section: 다른 Mac에서 보드 실행하기 -->

Update Anthill on the execution Mac before starting automations or runs in a language other than Korean. An older Mac can finish earlier work and accept manual runs in Korean. To use that Mac as an [approval device](#approval-devices), it must run 1.9.0 or later.

Keep your boards on one server Mac and choose which Mac runs each board. Scheduled boards assigned to an always-on server keep running while your laptop sleeps. Assign a board to your laptop when it needs the laptop's folders or AI sign-ins. Without added Macs, the server runs every board.

### Make the server available to another Mac
<!-- section: 서버를 다른 Mac에서 열리게 하기 -->

Install Tailscale on both Macs and sign in to the same tailnet. [Tailscale](https://tailscale.com).

1. On the server Mac, run `tailscale serve --bg --https=4848 http://127.0.0.1:4848`. If `tailscale` is unavailable in Terminal, use `/Applications/Tailscale.app/Contents/MacOS/Tailscale` in its place. Use Serve for tailnet access. Keep `funnel` disabled so the server stays off the public internet.
2. Set `AFLOW_TAILNET_ORIGIN` to the server's address, in the form `https://name.ts.net:4848`.
3. To restrict access, set `AFLOW_TAILNET_USERS` to a comma-separated list of Tailscale sign-in email addresses. Only devices signed in as those users can open the app at that address. If this setting is unset, anyone on the same tailnet can open and edit boards.

For a server that starts at login, configure these variables in its launch settings. [Server switch](#submarine).

### Add a Mac
<!-- section: Mac 추가하기 -->

1. Download Anthill to the new Mac.
2. On the server, go to **Settings → Connections → Execution Macs** and select **Add Mac**. On the new Mac, open Terminal in the downloaded folder and paste the displayed command. It installs the required files and connects the Mac.

Both Macs must be signed in to Tailscale with the [owner's](#sign-in) account. Once connected, the new Mac appears in the diagram. It uses the Mac's computer name, which you can change in Settings.

The added Mac starts Anthill when you log in to macOS. Open boards at the server address. The added Mac has no separate board interface. **Add only Macs you own.** Each added Mac keeps daily backups of every board and its files.

| Command | What it does |
|---|---|
| `bin/aflow-machine join <server-url>` | Connects the Mac and enables launch at login. Run it again on a connected Mac to update it. Add `--new` to register it as a new Mac. |
| `bin/aflow-machine status` | Shows whether the service is running and displays recent logs. |
| `bin/aflow-machine leave` | Stops the local service and clears its connection. The data folder and the entry on the server remain. Remove the Mac separately in the server's settings. |

An execution Mac does not update itself. After updating the server, get the new repository version on the execution Mac, run `npm install`, and run `join` again.

### Choose where a board runs
<!-- section: 실행할 곳 고르기 -->

Once another Mac has been added, the [owner](#sign-in) can choose **Run on** in the board’s **Run** tab. Otherwise the server runs the board. Wait for any active run to end before moving the board.

- The board uses the assigned Mac's models, skills, and AI sign-ins. Approved commands run on that Mac.
- A board with a connected folder runs on the Mac that contains the folder. In **Connect a Mac folder**, start with **Mac that has the folder**.
- A folder-triggered automation watches a folder on the assigned Mac. Moving the board to another Mac disables the automation and records the reason. Choose a folder on the new Mac and enable the automation again.
- The sidebar shows each board's execution location with a laptop, desktop, or cloud icon. Boards assigned to another Mac show its name and whether it is offline.
- The computer that stores the boards appears at the bottom left.

### When a Mac disconnects or shuts down
<!-- section: 연결이 끊기거나 꺼지면 -->

| What happens | How Anthill responds |
|---|---|
| A Mac loses its server connection during a run | The assigned Mac continues. It sends the results when it reconnects, including after the server restarts. |
| The assigned Mac is off at the scheduled time | The run shows **Waiting to start** and starts once when the Mac comes back online. Boards assigned to the available server still run on schedule. |
| The assigned Mac shuts down during a run | The run resumes after the Mac comes back online. An interrupted AI step starts over. If a command was in progress, Anthill asks someone to verify the outcome before continuing. It does not rerun that command. |
| You stop a run on an offline Mac | The status shows **Stopping** until the Mac reconnects. A run that has yet to start stops immediately. |
| You try to start or approve a run on an offline Mac | Anthill rejects the request and gives the reason. |
| You remove a Mac in Settings | Runs in progress end as failed. Folder connections are removed and the server takes over the boards. If the Mac was offline when removed, it may keep working on its current steps until it reconnects. |

**Before restoring an execution Mac's data from an older copy, remove that Mac in the server's settings.** Restoring while the Mac is still assigned can repeat external commands that already ran.

After a restart, Anthill starts when someone logs in. A Mac with FileVault enabled requires a person to log in after restarting it.

### Back up and restore boards
<!-- section: 백업과 되살리기 -->

Each added Mac backs up the server's boards and files daily under `~/.local/share/agentic-flow-machine/data/backup`. Anthill keeps dated board snapshots for the last 14 days. The `files` and `images` directories sit beside the dated folders and are shared by the snapshots. Keep the dated folder and both directories together for a restore. If the board count falls below half the earlier backup's count, Anthill retains the older backups. This daily backup requires at least one added Mac.

To restore, replace the placeholders with the dated backup folder and a destination that is empty or does not exist. Quote paths that contain spaces.

```sh
bin/aflow-restore <backup-date-folder> <new-data-folder>
```

- The command writes to the new folder and preserves the source data. Stop the running Anthill server, set `AFLOW_DATA` to the new folder, and start it with that setting.
- Anthill cancels runs that were active or waiting when the snapshot was taken to prevent duplicate work.
- Automations are off after a restore by default. With `--keep-automations`, eligible schedule- and board-triggered automations that were enabled stay enabled. Missed schedules are skipped. Folder-triggered automations stay off. Check the folder before turning one back on.
- Enable notifications again on each phone or Mac.
- Register the Mac that stores the boards as an [approval device](#approval-devices) again. Other Macs and phones stay registered.

## Get started in the app
<!-- section: 처음 쓸 때 -->

Select **?** in the top right to open Help. From **New board**, you can also start the walkthrough.

| Help tab | What it does |
|---|---|
| Ask | Describe a goal or ask where to find a feature. The connected AI explains what is available and suggests a nearby option if needed. It receives your question, prior help messages, and the guide. It uses **My model** in Settings and does not receive board content. |
| Walkthrough | Create a practice board to add and name nodes, set up steps, run them, approve a step, add comments, and view history. Start at any step. The walkthrough uses sample text without calling AI. |
| What you can do | See the main features and where to find them. |
| Shortcuts | Look up keyboard and mouse controls. |
| Check connections | Check installation and sign-in for Codex, Claude Code, Grok, and OpenCodex on this Mac. One of Codex, Claude Code, or Grok is enough. OpenCodex is optional. If setup is missing, Anthill shows commands to paste. **Register** adds both the Anthill MCP and the skill to the user settings for Codex, Claude Code, and Grok Build. It preserves settings you added yourself. When sharing is enabled, Anthill shows a Terminal command so you can supply your invitation key. |

Invited editors see **What you can do** and **Shortcuts**.

On first launch, the board list is empty. To delete a board later, open its **⋯** menu in the sidebar and choose **Delete board**. Confirm permanent deletion of its nodes, comments, chat, and run history.

The bottom-left version text is neutral when online, yellow while syncing or connecting, and red when offline. The dot on your icon in the top right is green when online, yellow while connecting, and red when offline.

## Operating rules and session records
<!-- section: 운영 규칙과 세션 대조 -->

Choose **Connect a Mac folder** in the sidebar to open project rules and the work map for a connected folder. Select a board name to open the editor. **Project rules** opens a read-only canvas in the same theme. **Edit board** returns to your saved nodes and connections.

1. Choose Codex or Claude Code. Select a document and heading, or search the rules.
2. Select a session on the left. Select a rule or edge to see source excerpts and evidence on the right.
3. Choose **Only rules with related activity** to narrow the comparison. Open **Activity trace** to see observed calls and results in recorded order.

Dotted arrows show consecutive numbered items in a section. Dotted lines between documents and individual items show containment.

| Tool | Global instructions | Project root |
|---|---|---|
| Codex | `~/.codex/AGENTS.md`, `AGENTS.override.md` | `AGENTS.md`, `AGENTS.override.md`, `PROJECT.md` |
| Claude Code | `~/.claude/CLAUDE.md` | `CLAUDE.md`, `.claude/CLAUDE.md`, `PROJECT.md` |

Set `CODEX_HOME` or `CLAUDE_CONFIG_DIR` to an absolute path to read global instructions there. Anthill checks the project root and does not scan subfolders for rules. Verify separately which documents and revisions the session actually received.

The comparison uses today's rules and recorded activity. A rule to run `npm test` is marked “Compliant” when Anthill finds the call and its successful result. A call to an expressly prohibited tool is marked “Noncompliant”. These marks cover the comparison only. They cannot establish what instructions the session received at the time or whether it followed them.

Use `[Codex]` or `[Claude Code]` to mark rules for a particular tool. Unclear conditions or insufficient evidence yield an unverifiable result. Tool names in code and worker roles serve as context.

Comparisons require a project connected with human access. Anthill reads up to 128 KiB per instruction file and checks up to 120 candidates. It displays up to 120 sessions from the most recent 8 MiB.

When reading starts partway into a large log, Anthill shows the file's byte offset. It excludes segments whose folders it cannot verify. Comparing rules and records does not call a model.

## Link another board
<!-- section: 다른 보드 링크 -->

Reuse a board inside another board. The link appears as a group and follows changes to its source.

| Task | Control |
|---|---|
| Insert a link | Drag a board from the sidebar onto the canvas. You can also right-click the background and choose **Board link**. |
| Change the source | Right-click the link and choose **Edit original**. Edits are permanent and affect every board that links to the source. |
| Move, collapse, or connect | Use the same controls as for a group. Dragging an item inside the link selects the entire link. |
| Remove the link | Right-click and choose **Remove link**. The original board remains available. |

A linked board has a link icon and a double border with a dashed outer line and solid inner line. If Anthill cannot open the source, it highlights the border in orange and gives the reason. Links cannot form cycles.

A run includes the source board's steps. They run in the Mac folder of the board containing the link. The source board's title and content are excluded from **AI** and Submarine requests and hidden from invited editors.

## Reference another board
<!-- section: 다른 보드 참조 -->

In **Properties → Reference another board**, record a source without embedding its layout. The reference records the source title, revision, board ID, and node ID. Executable commands stay on the source board.

Anthill stores the reference with the description as metadata and displays it separately from the body text. Use **Open original node** to open the current board revision.

Use **Add the entire board as a node** to reference a board from another project. Select the reference to see the latest title and node count. Use **Open source board** and the back control to move between boards. The reference does not run the other board's steps.

## Work map
<!-- section: 작업 지도 -->

Open a project's **Work map** to trace conversations and decisions. **How to use the map** explains the two views.

If there are no work records, the map opens **Session map** first. It shows activity from Codex and Claude Code in the connected folder. Search for a title or select a conversation to see recent activity and related records.

Connections join identified parent sessions and subtasks in the same project. Separate conversations appear on their own. **Reply received** describes the latest activity.

The map uses the title recorded by Codex or Claude Code when available. For unnamed subtasks, it shows their role and alias, or a short ID if neither is available.

If the project has work records, the map opens **Work records** first. Add important decisions and evidence yourself. Anthill leaves decision capture to you.

1. Choose a session and select **Record this session**. Anthill fills in the title, source, and related session. To write without a session, select **Add record**.
2. Enter the decision and its reason. Select **Save record**. On the next record, use **Link earlier records** and save to add an arrow to the map.
3. Select **Start from the beginning** to review one event at a time. **Back to latest** selects the most recent unfinished record, or the final record if all are complete.
4. In **Timeline**, search for a word or number you remember. Use **Copy this context** to bring a summary of the selected work into a conversation.

Select **Edit board** to return to the canvas. Recording work grants no approvals and leaves executable nodes intact.

Reading and editing work records requires human access. After disconnecting a folder, reconnect the same path to reopen its records.

## Projects and quick edits
<!-- section: 프로젝트와 빠른 편집 -->

Choose a Codex or Claude Code project under **Connect a Mac folder** in the sidebar. If you added an execution Mac, first choose **Mac that has the folder**. Only the signed-in [owner](#sign-in) can connect a folder. Each folder appears once. On first connection, Anthill creates a default board and opens **Project rules**.

When you run a board with a connected folder, AI reads files there and approved commands run there. A board without a connected folder runs in the Anthill app folder on the assigned Mac. Moving a board to another folder requires approval again, including for commands you previously allowed. Wait for an active run to finish before changing the folder. If the folder is missing, the step stops and shows the reason.

An existing project connection keeps its boards. If a folder is missing from the list, choose **Choose another folder** to pick it on the Mac.

For an empty project without a folder, select **New project** above the board list. To organize existing boards, choose **Select**, pick the boards, and choose **Group into a project**. **Group boards** opens the same dialog when no projects exist. Name a new project or choose an existing one. Boards retain their individual content.

**New board** adds a board to the current project. Use **Board settings** to move a board or change the default board. Settings for a deeper subproject take precedence. In a folder with no default board, a new session opens with no board selected automatically.

The local server saves board changes even when the browser is closed. For connected projects, Anthill reads Codex and Claude Code logs to count sessions and show the type and time of the last 12 activities. The activity database excludes message bodies and tool arguments. Missing source logs and records over 4 MiB are excluded. The first connection can take time as Anthill reads history in batches. Disconnecting a project stops its folder watch. A connected parent project's scope still applies.

The MCP launcher passes its starting folder as `AFLOW_PROJECT`. For clients that launch from a fixed folder, set this variable in the project MCP configuration. Reconnect MCP in open sessions to load new tools.

- **Quick add in AI.** Enter `/node Review` in the **AI** tab to add a node named “Review” relative to the selection. With no selection, the node stands alone. A recognized request shows **Quick add node “Review”** before you send it. You can also use the Korean shortcut, <code>/&#45432;&#46300; &#44160;&#53664;</code>. Anthill keeps the title as you type it.
- **MCP edits.** `node_add` resolves placement and connects the node in one call. Use `quick_edit` to change titles, descriptions, or assignees. If the location is ambiguous, specify the node or edge ID.
- **Service integrations.** Add a node with instructions for what to do. Configure the required access in the external service before running it.

## Authorship and edit history
<!-- section: 만든 사람과 이력 -->

Select a node or edge to see who created it and its last edit in **Properties**. **Connected nodes** lists neighbors and lets you jump to them. **Edit history** shows who changed what, up to 200 recent entries. Moves that only changed position are counted without details.

On private boards, edits are attributed to the signed-in account. When sharing is enabled, the owner's edits are attributed to **Owner**. The [owner](#sign-in) can turn on sharing under **Chat → Work with others** and issue a separate invitation key to each person. The owner must [confirm their identity](#approval-devices) when enabling sharing and when issuing a key. While sharing is enabled, only the owner and invited people can open boards on this server. Invited people can see history from the time they joined. Joining from another Mac is currently unavailable.

While sharing, Codex, Claude Code, and Grok conversations also need an invitation key. It permits editing and commenting on the invited board. This key grants no access to create or run boards or to listen for web chat.

To return to personal mode, the owner stops sharing all boards and selects **Return to personal mode** in **Chat**. Previous invitation keys are revoked and stay revoked if you share again. Anthill retains shared chat and shows it if you share the board again. Re-register any programs set up with an invitation key under **Check connections**.

## Work on a board with a chat
<!-- section: 대화와 함께 보기 -->

Codex, Claude Code, and Grok chats can draw boards and see the edits you make. First, [connect your agents](#connect-agents). If an open chat doesn’t show the tools, reconnect MCP.

### Conversation sketches
<!-- section: 대화 그림 -->

When a conversation involves several branches or steps, the chat asks once, “Shall I draw that for you in Anthill?” If you decline, it won’t ask again in that chat. Turn this off under **Settings → Connections → Let chats suggest a diagram**. You can still ask it to draw.

| What you want to do | How |
|---|---|
| View sketches | Select a chat under **Conversation sketches** in the list on the left. Each chat’s sketches are grouped together. Use the top bar to turn pages. |
| Keep a sketch | Select **Keep** in the top bar. You can add it to a project right away. Moving it into a project, pinning it, or linking it from another board also keeps it. |
| Delete sketches | Open ⋯ in the top bar and select **Delete all sketches in this chat**. Boards you kept stay available. |

You can view and edit sketches you haven’t kept. Keep one to run it, automate it, share it, or connect a Mac folder. Sketchbooks unopened for 30 days are placed under **Past sketchbooks**, where they stay until you delete them.

### Work together
<!-- section: 함께 보기 -->

Select **Work together** at the top and copy the connection prompt into the chat. You can also say “Let’s look at this board together.”

- If you change a connection, step, assignee, or text, the chat explains what the change means and what it affects, then asks whether to proceed. Moving, resizing, recoloring, or collapsing items alone keeps it quiet.
- The chat is notified once, 5 seconds after the last edit. If you keep editing, it’s notified once a minute. Reverting the changes sends no notification.
- The top right shows the programs following the board. Select one to see **Stop following**.
- When the same chat draws a new sketch, the view follows it to that page.
- Notifications to the chat contain only the IDs of changed items. The chat reads the board to see the changes.
- While sharing is on, the chat stays quiet. It reads the changes the next time you message it.

The chat starts `anthill watch` to deliver notifications in Claude Code and Grok. Codex uses `codex queue`.

### Read the board with tools
<!-- section: 도구로 읽기 -->

- `board_sync(flow_id)` remembers the initial structure for each chat. Later calls return changed rows and deleted IDs. Node and edge text is shortened to 320 characters. Fingerprints signal changes to commands and output schemas. Use `flow_get` for details. Pass `follow: true` to follow the board.
- Pass `sketch: true` to `flow_create` to create a conversation sketch.
- Use `point` to indicate a canvas item. Use `wait_s` to wait up to 120 seconds for changes. Programs that support subscriptions subscribe to `anthill://board/{flow_id}`.
- `flow_edit` and `flow_apply_ops` require the current `base_rev`. The server returns 409 if the revision differs.
- Use `board_leave` to disconnect. Chats without a subscription expire after 15 minutes without a call. One chat can connect to up to 8 boards.

You can also start with **Create board from a conversation** in the **AI** tab. Prepare a request from selected messages or a pasted conversation. Review it before sending, then preview the proposal before applying it.

For compatibility with existing installations, the MCP server and skill keep the name `agentic-flow`, and the launch scripts keep the `aflow-*` names.

## Start Anthill
<!-- section: 켜기 -->

You need Node 22.13 or later. Check with `node --version`. If needed, install it from [nodejs.org](https://nodejs.org). Install dependencies and build the interface once.

```sh
# Run from the repository root.
npm install
npm run build
```

For later launches, start the server.

```sh
./scripts/aflow-server
```

You can also use `npm start`. To start Anthill at login, run `bin/aflow-deploy` after `npm run build`. Stop a copy running in Terminal before moving its data. Deployment copies the app to `~/.local/share/agentic-flow/app` and adds a macOS login job if needed.

On first launch of that install, Anthill copies your existing boards and files to `~/.local/share/agentic-flow/data`. It keeps the source data and avoids overwriting boards already there. The installed app then [checks for updates automatically](#updates).

To disable launch at login, run `launchctl bootout gui/$(id -u)/com.local.agentic-flow` and remove `~/Library/LaunchAgents/com.local.agentic-flow.plist`. This keeps your boards.

| Install or launch issue | What to check |
|---|---|
| The launcher cannot find Node | Verify Node 22.13 or later is installed. Set `AFLOW_NODE` to the Node executable if needed. |
| The web interface is missing | Run `npm run build` in the repository root and try again. |
| Port 4848 is already in use | If Anthill is running in Terminal, press Control+C there and try again. |
| The login service does not open | Check `~/Library/Logs/agentic-flow.log` on the Mac. |

Installation and launcher messages use `AFLOW_LOCALE` first, then the Terminal locale. For example, `AFLOW_LOCALE=en bin/aflow-deploy` requests English installation messages. This choice is separate from **App language**.

### Sign in
<!-- section: 로그인 -->

Anthill opens to the sign-in screen. Select **Continue with Google** to sign in with Google. When Anthill offers your local Mac user or your device's Tailscale account, the button shows your name, for example **Continue as Alex**. Google sign-in works without registering your own Google app. After 90 days of inactivity, sign in again.

Only an owner can connect execution Macs and folders, approve commands, pre-approve automation steps, and manage sharing. Anthill determines the owner in this order.

1. The email addresses listed in `AFLOW_OWNERS`.
2. This Mac's Tailscale account if `AFLOW_TAILNET_ORIGIN` is set.
3. The first account to sign in with Google on this Mac if neither setting is present.

Continuing with the local user account on the server Mac always signs you in as an owner. Other Google accounts can sign in if listed in `AFLOW_TAILNET_USERS`. Without that list, they can sign in from a device on the same tailnet. Select **Sign out** from your profile menu at the top right or from **Settings → Account**.

Google sign-in uses the public sign-in service at `https://anthill-login.vercel.app`. The service passes your Google name, email address, and profile picture URL to the Anthill instance that started sign-in. The service retains none of those fields and receives no board content. On an address you use for the first time, confirm that it is your Anthill address. To host the sign-in service yourself, set `AFLOW_LOGIN_URL`. [Sign-in service setup](docs/i18n/en/login.md)

### Approval devices
<!-- section: 승인 기기 -->

Each time you approve a command, confirm your identity on a registered device. A Mac shows a Touch ID prompt, and a phone uses a passkey. A Mac without Touch ID asks for its password.

| Action | Identity check |
|---|---|
| Approve a command, select **Always allow this command**, use **Pre-approve** for an automation, turn on sharing, issue an invitation key, or add or remove an approval device | Every time |
| Approve a result | Once every 12 hours per page. Anthill skips the check if no approval device is registered. |
| Run an already allowed command or a pre-approved automation | No identity check |

Register a device when you first approve a command. You can also add and remove devices under **Settings → Account → Approval devices**.

- Register the first device on the Mac that stores the boards. During the first 15 minutes after starting 1.9.0 for the first time, you can also register from an already connected Mac.
- After that, confirm on a registered device before adding another. If no device is available to confirm, run `anthill confirm open` on the Mac that stores the boards. You have 15 minutes to register one device. Check the list afterward.
- The Touch ID prompt requires the Xcode command-line tools. If they’re missing, Anthill shows the installation command.
- To register your phone, open Anthill on it using its [Tailscale address](#make-the-server-available-to-another-mac).

A program that imitates browser requests still needs this check to approve commands. The check has limits.

- It cannot stop programs running under the same Mac user account from changing Anthill’s code or data files. A program that reads the connection key file can impersonate that Mac or display a prompt with different text.
- The result approval prompt alone cannot tell you who opened it. Confirming it does not run a command.
- Read the prompt and use your fingerprint only if it matches the action you requested.

### Updates
<!-- section: 업데이트 -->

A login installation checks the repository's `main` once an hour. When a newer version is available, Anthill downloads and tests it in the background. **New version** appears at the top when it is ready. To switch versions, choose **Restart now**, or **Interrupt and restart** if a board is running. To check on demand, open **Settings → Updates → Check now**.

- **Unsaved work.** Save or send anything you are still editing before you restart. Anthill warns you if there is unsaved or unsent text. If another window restarts the app while you write, Anthill prompts you to refresh when ready.
- **Preflight.** Before restarting, Anthill tries to open a copy of the boards with the update. If the check fails, it keeps the current version.
- **Backup.** Anthill copies the board data to `~/.local/share/agentic-flow/update/data-before` just before switching. Only the latest copy is retained.
- **Rollback.** If the new version fails to launch four times in a row, Anthill starts the previous version. Board data must be restored separately if needed. Stop the server and copy the contents of `data-before` to `data`.
- **Active runs.** Anthill warns before interrupting a run. An AI step restarts from the beginning. A command step waits for you to confirm the outcome.
- **Repository access.** Git on this Mac needs a GitHub login with read access to the repository.
- **Local changes.** A deployment with uncommitted changes or commits outside `main` stays on that version. After merging into `main`, run `bin/aflow-deploy` again to resume updates.
- **Manual starts.** Anthill started with `npm start` stays on the version you launched. To disable update checks for a login installation, set `AFLOW_UPDATE=0` in its launch configuration. It continues to start the installed version.

After you sign in, you can edit your boards. New tabs load both the notes and the executable workflow. Use `@` in comments or chat to pick a recipient. Choose the corresponding request button, such as **Request a reply from Codex**, to send the message to the model. [Open Anthill](http://127.0.0.1:4848/).

Choose a model in **Settings → Models → Models for mentions**. By default, @Codex uses `gpt-6.1-terra`, @Claude uses `opus`, and @Grok uses the Grok CLI default. If `gpt-6.1-terra` is unavailable in Codex, @Codex uses the Codex default. The request button and the reply show the model. Claude and Grok report the model that answered. Codex displays the requested model, or its chosen model if none was requested.

The server listens only on this Mac at `127.0.0.1`. Use it only on a trusted personal computer. Other programs on the same computer can reproduce browser requests to read and edit boards. Approving commands also requires an [identity check](#approval-devices). Keep the service off public proxies and tunnels. Anthill treats requests forwarded through `ssh -L` or other proxies as if they came from the owner at this Mac. Use Tailscale Serve with `AFLOW_TAILNET_ORIGIN` only to connect from your own devices. You can restrict access with `AFLOW_TAILNET_USERS`. Retain the access controls on any protected shared installation. [Make the server available to another Mac](#make-the-server-available-to-another-mac).

Only the [owner](#sign-in) can connect project folders and approve commands.

**Data and backups.** Boards are stored in `aflow.db`. Uploads and generated images are in the adjacent `files` and `images` directories. Manual starts use the app's `data` directory. Login installations use `~/.local/share/agentic-flow/data`. Stop the server and copy the entire data directory to back it up. Added Macs also make daily backups. A second server cannot start on the same data directory. [Back up and restore boards](#back-up-and-restore-boards).

All of these startup settings are optional.

| Environment variable | Purpose | Default |
|---|---|---|
| `AFLOW_PORT` | Port to listen on | `4848` |
| `AFLOW_HOST` | Listen address on this Mac | `127.0.0.1` |
| `AFLOW_DATA` | Board and file directory | `data` in the app directory |
| `AFLOW_NODE` | Path to the Node executable | Detected automatically |
| `AFLOW_LOCALE` | Override the language of installer and launcher messages | Terminal locale |
| `AFLOW_OWNERS` | Comma-separated email addresses of this Anthill instance's owners | See [Sign in](#sign-in) |
| `AFLOW_LOGIN_URL` | Google sign-in service URL. Set to `0` to disable Google sign-in. | `https://anthill-login.vercel.app` |
| `AFLOW_OPENCODEX_URL` | OpenCodex address. Setting this selects OpenCodex until you choose a connection in Settings. | `http://127.0.0.1:10100/v1` |
| `AFLOW_ASSISTANT_AGENT` | Initial assistant program | `codex` |
| `AFLOW_UPDATE` | Set to `0` to disable update checks. | On |
| `AFLOW_SUBMARINE` | Set to `0` to disable Submarine. | On |
| `AFLOW_SUBMARINE_TALK_MODEL` | Model used by Submarine. IDs starting with `anthropic/` use Claude Code. Other IDs use OpenCodex. Changing it requires new consent. | `anthropic/claude-sonnet-5-6` |
| `AFLOW_TAILNET_ORIGIN` | URL for other devices via Tailscale Serve. Use `https://name.ts.net:port` and omit the port for 443. Without `AFLOW_TAILNET_USERS`, anyone on the tailnet can open and edit private boards. | Unset |
| `AFLOW_TAILNET_USERS` | Comma-separated Tailscale sign-in emails allowed to use the Tailscale address. | Anyone on the same tailnet |
| `AFLOW_NAME` | Name of the server in **Run on**. | This Mac's name |
| `CODEX_HOME`, `CLAUDE_CONFIG_DIR`, `GROK_HOME` | Alternate data directory for each tool | Each tool's default directory |

For Korean speech, Submarine can use a separately obtained Northpole model to finalize utterances. Otherwise it uses macOS speech recognition. Model weights are distributed separately from this repository.

| Environment variable | Purpose |
|---|---|
| `AFLOW_NORTHPOLE_DELIVERY` | Directory with the model inventory. Required to read the other Northpole settings. |
| `AFLOW_NORTHPOLE_ROOT` | Directory with the model files |
| `AFLOW_NORTHPOLE_PYTHON` | Absolute path to Python used to run the model |
| `AFLOW_NORTHPOLE_PYTHONPATH` | Optional extra module directories separated by `:` |
| `AFLOW_NORTHPOLE_MODEL` | Model selection. The default is `nano`. |
| `AFLOW_NORTHPOLE_TRIAL` | Optional SHA-256 of the weights for a model version pending recommendation |

When registering MCP for a conversation, use `AFLOW_URL` for the Anthill URL, `AFLOW_ACTOR` for attribution, `AFLOW_EDITOR_TOKEN` for your invitation key when sharing, and `AFLOW_PROJECT` for the working folder. Set `AFLOW_LOCALE` in the MCP environment to choose its language separately from **App language**. The exact values are `ko`, `en`, `ja`, `zh-Hans`, `zh-Hant`, `es`, and `fr`. A missing or unsupported value uses `ko`.

You can open the same board in several browser windows. Other windows show as **Me (another window)** and edits sync in real time.

## Canvas controls
<!-- section: 화면에서 하는 일 -->

| Action | Shortcut or control |
|---|---|
| Add a child node | Select a node, or start typing its title, then press Tab. Repeating Tab adds one level at a time. |
| Add a sibling node | Select a node or start typing a new title, then press Enter. |
| Select a node | Press an arrow key to select a nearby node in that direction. |
| Commit a new title | Press Shift+Enter. Up or Down also commits and selects another node. Left or Right changes nodes at the start or end of the title respectively. |
| Replace a title by typing | Select a node with the arrow keys and start typing. Enter commits the title. Esc cancels. |
| Edit a title | Double-click it or press F2. Press Enter to commit. |
| Name or describe a connection | Double-click the connection or select it and press F2. You can also right-click and choose **Name the connection**. Enter or a click outside saves. Esc cancels. |
| Cancel title input | Press Esc. Nodes already created stay on the board. |
| Arrange | Press Cmd+L or select **Arrange** in the toolbar. This arranges the connected diagram for the selected nodes, or the entire board when nothing is selected. |
| Node type, assignee, and output format | Use the **Properties** tab on the right. |
| Request a change | Select a node or edge and open **Comments**. |
| Run or approve | Open **Run**. |
| Select several nodes | Drag with the left mouse button from an empty area, or Cmd-click nodes. |
| Pan | Hold the middle mouse button and drag. On a trackpad, hold Space and drag. |
| Undo or redo | Use Cmd+Z to undo. Use Cmd+Y or Shift+Cmd+Z to redo. |
| Place a new node | Double-click the background or drag an edge into empty space. |
| Group or ungroup | Select multiple nodes, right-click and choose **Group** (Cmd+G). Use Shift+Cmd+G to ungroup. |
| Move a node into or out of a group | Drag it inside or outside the group. You can nest groups. |
| Collapse or expand a group | Select the arrow before its name. |
| Merge branches | Under **Who will do this?** in **Properties**, choose **Join branches**. |
| Theme, background, grid, connection types, and style samples | Deselect everything and open **Style**. |

## Workflow modes and layout
<!-- section: 플로우 모드와 배치 -->

- **`agentic`.** An executable workflow. New documents start with a start and end node.
- **`concept`.** A map of ideas and relationships. In the app, begin with a title or choose an example. In the existing API, omitting the example starts with one topic node. The server validates the document structure.
- **Saved positions.** The canvas uses saved coordinates. When you open an old automatic layout (`auto`), it first displays its usual positions and saves them on the first edit.

## Workflow assistant
<!-- section: 플로우 어시스턴트 -->

Send a description to draft a board or organize existing nodes and connections. The assistant asks about ambiguities and proposes edits. Review the proposal, then choose **Apply** or **Reject**.

The assistant can call Codex and Claude Code from their CLIs. Its initial default is `codex`. If only Claude Code is available, the default is `claude`. Override the default with `AFLOW_ASSISTANT_AGENT`. Agent, model, and reasoning effort settings saved through `PUT /api/settings` persist across server restarts.

For model lists, Anthill calls `codex debug models` or `grok models` using authentication without passing user settings. Lists are cached for 10 minutes. In **Check connections**, select **Check again** to refresh them.

Choose the connection under **Settings → Connections → Codex connection**. **Codex CLI** is the default. **OpenCodex** routes Codex through OpenCodex and adds models from providers configured there. Claude and Grok always connect through their own CLIs. **Codex default model** follows the model and connection in Codex's `config.toml`, including OpenCodex if configured. Boards or settings already using an OpenCodex model select OpenCodex on first launch. If OpenCodex is down, Codex uses its CLI. Steps requiring a model available only through OpenCodex fail with an explanation.

Grok steps get file-reading tools or web search. They use only the skills selected for that step and have no personal rules, MCP, or shell. Attached images are available even on web search steps. Grok CLI has no “Maximum” reasoning level. For a model without Very high support, Anthill uses that model's highest available level. Use `AFLOW_OPENCODEX_URL` to set the OpenCodex endpoint. It defaults to `http://127.0.0.1:10100/v1`. Claude Code supports model aliases. [Claude Code model settings](https://code.claude.com/docs/en/model-config#model-aliases).

| MCP tool | Behavior |
|---|---|
| `assistant_wait` | Wait until a manual request arrives from web chat. |
| `assistant_pending` | Read pending requests and document context. |
| `assistant_reply` | Submit a reply with optional questions and proposed edits. |
| `assistant_read` | Read the conversation and proposal state. |

Use `GET /api/flows/:id/assistant` to read the conversation and `POST` to send a request on the same path. To request an agent reply or clear the conversation, sign in and use the app. A proposal becomes `stale` if it conflicts with a later edit to the same field. [HTTP API in the specification](docs/i18n/en/SPEC.md#12-http-api-prefix-api).

## Appearance and meaning
<!-- section: 모양과 의미 -->

- **Nodes.** Choose the fill, border color and width, shadow, width, and text formatting. The theme supplies unset properties. The 11 shapes are rectangle, rounded rectangle, capsule, circle, diamond, hexagon, parallelogram, document, cylinder, note, and speech bubble.
- **Themes.** Choose from 30 themes: 10 light, 10 dark, and 10 based on external palettes. External palettes include Okabe-Ito, Tableau 10, d3 Category10, ColorBrewer Set1 and Dark2, IBM Carbon, GitHub Primer, two Solarized variants, and Gruvbox. The canvas background can be set independently.
- **Edges.** Edges are curved. Set color, width (1–8), arrow direction, and pattern. The patterns are solid, dashed, dotted, dash-dot, and long dash. People and models both read the definition you enter in **Meaning**.
- **Connection types.** Use them as a legend. Disable **Run path** for a type to use its connections as annotations only.
- **Ports.** Add any number of inputs or outputs. Each has a name, definition, and value format (JSON Schema). Attach conditions to output ports on decision and approval nodes to choose an exit for each result.
- **Interface.** The controls follow macOS light or dark mode. The interface uses Montserrat and Pretendard.

## Connect agents
<!-- section: 에이전트 연결 -->

After starting the server, select **Register** under **Settings → Connections** or **? → Check connections**. This connects the MCP tools and the skill together. To register in Terminal, use the command below. When connecting another Mac, run it in Terminal on that Mac.

```sh
anthill setup
```

| Command | What it does |
|---|---|
| `anthill setup` | Registers Codex, Claude Code, and Grok Build. Use `--host codex` to select a host, `--dry-run` to preview changes, or `--remove` to unregister. |
| `anthill doctor` | Shows the status of the server, registrations, and skills without changing anything. |
| `anthill open [board-id]` | Opens the app. |
| `anthill confirm open` | Opens [approval device](#approval-devices) registration for 15 minutes. |
| `anthill version` | Shows the version. |

`bin/aflow-deploy` and `bin/aflow-machine join` install the `anthill` command in `~/.local/bin`. Updating to 1.9.0 or later in the app installs it too. If you can’t find it, run `bin/anthill` from the repository. Setup preserves other existing settings and skills you created yourself. It replaces Anthill registrations whose executable is missing.

| Agent | Where it registers | Skill |
|---|---|---|
| Codex | User settings. For a trusted project, `.codex/config.toml` | `~/.agents/skills/agentic-flow` |
| Claude Code | User settings. Per project, `.mcp.json` | `~/.claude/skills/agentic-flow` |
| Grok Build | User settings | `~/.agents/skills/agentic-flow` |

For a direct connection, configure `./scripts/aflow-mcp` as the stdio command. The optional `AFLOW_URL` and `AFLOW_ACTOR` default to `http://127.0.0.1:4848` and `agent`. On an added Mac, the launcher uses the connected server's URL unless you set `AFLOW_URL` explicitly. Register MCP there to edit the server's boards from Codex or Claude Code on that Mac.

```sh
claude mcp add --scope user agentic-flow -e AFLOW_ACTOR=claude -- "$PWD/scripts/aflow-mcp"
codex mcp add agentic-flow --env AFLOW_ACTOR=codex -- "$PWD/scripts/aflow-mcp"
grok mcp add --scope user -e AFLOW_ACTOR=grok agentic-flow -- "$PWD/scripts/aflow-mcp"
```

Try these requests in an agent conversation.

- “Draw a meeting preparation workflow in Agentic Flow.”
- “Run the meeting preparation workflow in Agentic Flow.”
- “Review the node selected in the browser.”
- “Draw this structure for me in Anthill.”
- “Let’s look at this board together.”
- “Enter listening mode so you can answer requests from web chat.”

Use `flow_focus` to read the browser selection and `flow_get` for context. Post suggested edits in comments for review. Use `flow_edit` for direct edits. To listen, select manual replies in the web app and call `assistant_wait` repeatedly. If the client has a shorter tool timeout, set `timeout_s` below it.

When a run starts from **Run**, the app calls `codex exec` or `claude -p` directly for their agent steps. The signed-in [owner](#sign-in) must [confirm their identity](#approval-devices) to approve computer commands. Agent steps run in a read-only sandbox. The CLI receives only the environment variables it needs for authentication.

The node and **Run** tab show live activities such as reasoning, search, reading, and writing, along with search terms. They come from CLI progress messages and are not stored. Use **Settings** to set the running node's glow to 0–200% for this browser. Animation uses MIT-licensed components. [thinking-orbs](https://libraries.dev/orbs) · [Thinking Orbs for connection status](https://21st.dev/@yogesharc/components/thinking-orbs) · [border-beam](https://libraries.dev/beam) · [metal-fx](https://libraries.dev/metal).

Agent steps isolate the owner's instructions and settings, including CLAUDE.md, AGENTS.md, hooks, and MCP. Codex uses a temporary `CODEX_HOME` with only its login. Claude Code runs with `--safe-mode`. Steps with selected skills use the original settings. Codex steps without a selected model also read `config.toml`. Web search steps have no access to local files. Steps with skills have no web access.

Steps without an output schema return a conclusion, key figures, supporting text, and sources. The supporting text can include tables, steps, lists, or diagrams. Select a result to open a card on the board and switch between text, document, and infographic views. Export to Word, or save document and infographic views as HTML or PNG. [Answer format](packages/core/src/answer.ts).

For other output types, choose **Output** in **Properties** or let **Plan** choose a type for each step.

| Output | Contents | Produced by |
|---|---|---|
| Image | Photos, illustrations, or paintings. Up to 12 images. | Codex (GPT Image) or Grok Imagine |
| Card | A set of images with titles and text overlaid by the app. Up to 12 cards. A solid color can replace an image. | Codex (GPT Image) or Grok Imagine |
| Video | Clips of about 6 seconds, up to four. | Grok Imagine |
| Table | Searchable and sortable tables and charts. Export to Excel or CSV. | The step's model |
| Options | Comparable options with a recommendation. Select one at a later approval step. | The step's model |
| Slides | Slides with speaker notes. Export to PPT. | The step's model |
| Web page | A single interactive web page. Export to HTML. | The step's model |
| Files | Text-based files such as code, calendars (.ics), subtitles, configuration, and SVG. Export to ZIP. | The step's model |

For outputs from tables through files, the model fills structured fields and Anthill displays and exports them. A text form of every output is retained. The next step receives the full result. Anthill checks for missing files and malformed JSON, calendars, or scripts, and requests one repair. Remaining issues are listed in the result for review. This check does not execute generated code. [Output formats](packages/core/src/works.ts) · [Output checks](packages/server/src/flaws.ts).

Generated pages run in an iframe with `sandbox="allow-scripts"`. Content Security Policy blocks external URLs. SVGs are displayed as images. Table cells are saved as data without formulas.

Turn on **Process list items separately** in **Properties** to process each entry in a table or list from the previous step. Anthill runs six at a time, up to 40, and combines the results. It identifies any items it could not process.

The model plans the scene and the image engine renders it. Images stay in `<data folder>/images/<run>` and can be saved as PNG, original files, or ZIP. Install the Grok CLI and run `grok login` to use Grok. Grok's privacy mode disables video generation. To change the default image engine or the model used by **Refine with AI** and **Plan**, open **Settings**. [Cards](packages/core/src/cards.ts) · [Image rendering](packages/server/src/images.ts).

Configure `model`, `effort`, and `skills` on agent and model-driven decision nodes. Use skill names returned by `GET /api/skills`. Manual MCP steps and automatic adapters receive the same skill paths.

A command (`task`) step requires the owner to review the actual command line and [confirm their identity](#approval-devices) before approving it, whoever created the step. The same gate applies when an agent edits and starts the board. To authorize the same command line in future runs, select **Always allow this command** during approval. A different command line, including one changed by inputs, requires new approval. Revoke permission in **Run → Always-allowed commands**. Commands marked **External action (requires approval)** need approval on every run. The always-allow option is unavailable for these commands.

## Attach and download files
<!-- section: 파일 넣고 받기 -->

Drag files onto the board, paste them, or use the paperclip. Drop onto a node to attach the file there. Connected steps receive text and images from attachments. An image-generation step can use a directly connected photo as a reference for the same person or object.

| Input | What Anthill reads |
|---|---|
| Text files | Full text, including legacy Korean encodings |
| docx, xlsx, pptx, hwp, hwpx, odt, ods, epub, doc, rtf | Text and tables, plus up to eight embedded images |
| PDF | Text, or images of the first 12 pages when the PDF has little text |
| Photos, including HEIC | Images, with large photos resized to 2,000px on the long edge |
| zip, tar, gz | The file list and enclosed text |
| SQLite, plist | Table structure and the first 30 rows, or configuration contents |
| Video | Eight evenly spaced frames. Requires ffmpeg. |

Audio and legacy xls and ppt files are unsupported. Anthill explains upload errors. A file can be up to 200 MB. To work per file, attach several files to one node and enable **Process list items separately** on the next step.

**Files** output can also save native docx, xlsx, pptx, and pdf files. PDF export requires macOS.

## Use a board as a tool
<!-- section: 보드를 도구로 쓰기 -->

A **Write it yourself** node can accept text or use **Choose**, **Scale**, or **File**. Anthill sends selected values to the next step as text. The **Run** tab collects these controls in a form.

| Control | Behavior |
|---|---|
| Presets | Name and save the current values. Switch them together. |
| Lock and randomize | Lock values to keep them when you choose a preset or randomize the form. |
| Create separately for each selection | When you choose several values in one input, Anthill generates one result for each value in parallel. |
| Aspect ratio | Use a choice name such as 9:16 to generate images at that ratio. |

Describe a generator or studio with adjustable inputs, then select **Plan** to turn the board into that tool. Before applying the plan, Anthill identifies anything it cannot do or handles differently.

## Turn long text into a board
<!-- section: 긴 글을 보드로 펼치기 -->

Paste a long prompt or specification into **New board** or onto the canvas. Select **Map as a structure**. Anthill immediately splits the text into groups and nodes on your board. A model adds branches, names, and relationships afterward. The original text stays on the board even if the model does not respond.

| Detail level | Result |
|---|---|
| As written | Splits only what is present. Recombining an unedited board reproduces the exact original text. |
| With detail | Adds about 280 missing details. |
| In depth | Adds about 1,400 details. Anthill marks added nodes. |

Changes or removals in nodes immediately affect the combined text. Nodes with adjustable values display ⇄. Select a group to read and copy its combined text. A whole group passes one combined input to the next step. Even with 2,000 nodes, the number of model calls follows the number of steps. Zoom out to see group names and select a group to zoom in.

## Node types
<!-- section: 노드 종류 -->

| Type | Behavior |
|---|---|
| `agent` | An agent performs the step. The output must match the JSON Schema to continue. |
| `task` | Anthill runs a command after human approval. An **External action** requires approval every time. After a failure, Anthill asks a person to check the outcome before continuing. |
| `decision` | A rule such as `steps.check.output.found`, or an agent's judgment, selects a branch. |
| `approval` | A person approves or rejects the step. |
| `gate` | A logic gate with no agent call. OR continues when one incoming path arrives. AND waits for all active incoming paths. |
| `group` | Contains a subflow. Edges enter through input ports, go through the group's rules, and leave through output ports. Child positions are relative to the top-left corner of the group. |
| `note` | Explanatory text that is never executed. |
| `draft` | A topic in concept mode or a node whose type has yet to be assigned. A draft on the execution path blocks the run. |

## Development
<!-- section: 개발 -->

```sh
npm test           # Tests for core, server, web, mcp, and cli
npm run typecheck  # Type-check all packages
npm run dev:web    # Web development server (5173). Start the server separately with AFLOW_DEV_ORIGIN=http://localhost:5173 and open the UI at that address.
```

For web development, open the web interface at [http://localhost:5173](http://localhost:5173/). [Project specification](docs/i18n/en/SPEC.md).

## License
<!-- section: 라이선스 -->

Anthill is available under the [PolyForm Strict License 1.0.0](LICENSE.md). You can read the source, but it is not open source.

- You may use Anthill for noncommercial purposes, such as personal projects, study, and research. Organizations named in the license, such as schools, government institutions, and charities, may use it too.
- You may not modify Anthill, build new software based on it, or distribute it.
- For commercial use, such as work for a for-profit company, get permission from [project820](https://github.com/project820) first.
- Third-party code and fonts keep their own licenses. `packages/web/src/thinkingOrbs.tsx` is under the MIT License.

If this summary and the license text differ, the license text applies.
