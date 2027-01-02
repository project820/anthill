# Anthill

**Draw a workflow. Claude Code, Codex, and Grok run it in the order you drew.**

Anthill is an open-source whiteboard for your Mac. Sketch the steps by hand, by voice, or from the chat you are already in, and give each one to an agent or a person. Steps that run a shell command wait for your approval.

![English](docs/images/languages/en-on.svg) [![한국어](docs/images/languages/ko.svg)](docs/i18n/ko.md) [![日本語](docs/images/languages/ja.svg)](docs/i18n/ja.md) [![简体中文](docs/images/languages/zh-Hans.svg)](docs/i18n/zh-Hans.md) [![繁體中文](docs/images/languages/zh-Hant.svg)](docs/i18n/zh-Hant.md) [![Español](docs/images/languages/es.svg)](docs/i18n/es.md) [![Français](docs/images/languages/fr.svg)](docs/i18n/fr.md)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/en/submarine-demo-dark.webp">
  <img src="docs/images/en/submarine-demo-light.webp" alt="Submarine previews a Check deposit node after Check stock, then saves the change when the user says “Save it”.">
</picture>

*This demo uses scripted requests and responses.*

## Install

You need macOS with Apple’s command line tools (for Git), Node 22.13 or later, and at least one of Claude Code, Codex, or Grok, signed in.

```sh
curl -fsSL https://raw.githubusercontent.com/project820/anthill/main/install.sh | sh
```

[The script](install.sh) fetches the source, builds it, and opens Anthill at `http://127.0.0.1:4848`. It then starts at login and offers new versions when they come out. To install from a clone instead, see the [guide](docs/i18n/en.md#quick-start).

## What it does

**Your chat draws, you correct.** When an answer has many branches, Claude Code, Codex, or Grok can draw it on a board. Move a line and the chat says what that changes, then asks whether to go on.

![Conversation sketches, grouped by chat on the left, with a diagram on the board.](docs/images/en/v1.9.0-sketchbook.jpg)

**The board runs.** Each step goes to an agent or a person. Anthill follows your lines, branches included, and stops where you asked for a review.

![A workflow that drafts a bookstore listing is waiting for approval at the review step.](packages/web/src/intro/en/run.webp)

**Commands wait for you.** The owner approves shell commands with Touch ID on a Mac or a passkey on a phone. You can allow a command you trust ahead of time.

**You can say it.** Turn on Submarine and say “Add ‘Check deposit’ after ‘Check stock’.” Check the preview, then say “Save it.” Your Mac turns speech into text by itself. This needs macOS 26 or later.

**It starts by itself when you want.** Run a board on a schedule, when a file arrives in a folder, or when another board finishes.

![Automations with their trigger, board, and latest result.](docs/images/en/automation.webp)

*Screenshots show a sample board with scripted responses.*

## Good to know

- Boards are stored on your Mac. What you send to an agent goes to that agent’s provider through the login you already have.
- The server and commands run on macOS only. You can open your boards from other devices through Tailscale.
- The app speaks English, Korean, Japanese, Chinese, Spanish, and French.
- The connection to chats has been tested with the terminal versions of Claude Code, Codex, and Grok.

## More

- [Full guide](docs/i18n/en.md)
- [What’s new in 1.10.1](docs/i18n/en/releases/v1.10.1.md) and [all releases](https://github.com/project820/anthill/releases)
- [Report a bug or share an idea](https://github.com/project820/anthill/issues)

## License

[AGPL-3.0](LICENSE.md). You may use, change, and share Anthill, at work too. If you share a changed version or offer it over a network, share its source under the same license. Versions 1.8.1 and 1.9.0 were released under the PolyForm Strict License. [Details](docs/i18n/en.md#license)
