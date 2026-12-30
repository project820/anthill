import { homedir } from 'node:os';
import { delimiter, join } from 'node:path';

/** Where Codex and Claude Code keep their own files. A home given outright is used as it is; otherwise the folders they were told to use count. */
export const programHomes = (home?: string) => home === undefined
  ? { codex: process.env.CODEX_HOME || join(homedir(), '.codex'), claude: process.env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude'), claudeSettings: join(process.env.CLAUDE_CONFIG_DIR || homedir(), '.claude.json') }
  : { codex: join(home, '.codex'), claude: join(home, '.claude'), claudeSettings: join(home, '.claude.json') };

/** Installers put programs in folders a terminal may not look in yet. They come last, so what a person set up goes first. */
export const withToolFolders = (path = '', home = homedir()) =>
  [...new Set([...path.split(delimiter).filter(Boolean), join(home, '.local', 'bin'), '/opt/homebrew/bin', '/usr/local/bin'])].join(delimiter);
