import { tmpdir } from 'node:os';
import { STAR_REPOSITORY, type StarAnswer, type StarAsked, type StarReply } from '@aflow/core';
import { ApiError } from './errors.ts';
import { childEnvironment, runProcess, type ProcessResult } from './process.ts';
import type { Store } from './store.ts';

/** How many boards have to have run to the end before anybody is asked. */
const ENOUGH_RUNS = 3;
const LATER_MS = 14 * 24 * 60 * 60_000;
const STARRED = 'user/starred/' + STAR_REPOSITORY;

export type StarRun = (args: string[]) => Promise<Pick<ProcessResult, 'code' | 'stdout' | 'stderr'>>;
/** The GitHub login of this Mac, by GitHub's own program. The login itself never passes through here. */
const github: StarRun = (args) => runProcess(['gh', 'api', '--hostname', 'github.com', ...args], {
  cwd: tmpdir(), timeoutMs: 15_000, env: childEnvironment(['GH_TOKEN', 'GITHUB_TOKEN', 'GH_CONFIG_DIR', 'XDG_CONFIG_HOME']),
});

/**
 * Asks the owner once for a star, and once more two weeks after "later". GitHub hears nothing until the owner presses:
 * whether there is a login, whose it is and whether the star is there already are all looked up after that.
 */
export class Star {
  private working = false;
  constructor(private readonly store: Store, private readonly now: () => number = Date.now, private readonly run: StarRun = github) {}

  state(): StarAsked {
    const { done, again } = this.store.setting('star') ?? {};
    return { ask: !done && this.now() >= (again ?? 0) && this.store.completedRuns() >= ENOUGH_RUNS };
  }

  async answer(answer: StarAnswer): Promise<StarReply> {
    if (this.working) throw new ApiError(409, '앞선 요청을 처리하고 있습니다. 잠시 뒤 다시 눌러 주세요.');
    this.working = true;
    try {
      if (answer === 'star') return await this.give();
      if (answer === 'undo') return await this.takeBack();
      const before = this.store.setting('star');
      // Another window that still shows the same question has been answered with it.
      if (answer === 'later' && !before?.done && this.now() < (before?.again ?? 0)) return { starred: false };
      // The second "later" is taken for a no.
      if (answer === 'later' && !before?.done && !before?.again) this.store.setSetting('star', { again: this.now() + LATER_MS });
      else if (!before?.done) this.store.setSetting('star', { done: answer === 'opened' ? 'opened' : 'never' });
      return { starred: false };
    } finally { this.working = false; }
  }

  private async give(): Promise<StarReply> {
    const who = await this.run(['user', '--jq', '.login']), account = who.stdout.trim();
    if (who.code !== 0 || !/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(account)) return { starred: false };
    const there = await this.run(['--silent', STARRED]);
    // Only a clear "not there" is one. Anything else goes on by the page of GitHub.
    // Asked again from another place, a star that was given from here can still be taken back.
    const given = there.code === 0, already = given && this.store.setting('star')?.account !== account;
    if (!given && (!/HTTP 404/.test(there.stderr) || (await this.run(['--silent', '-X', 'PUT', STARRED])).code !== 0)) return { starred: false };
    this.store.setSetting('star', { done: 'starred', ...(!already && { account }) });
    return { starred: true, account, already };
  }

  /** Takes back only what was given from here, and only with the login that gave it. */
  private async takeBack(): Promise<StarReply> {
    const { account } = this.store.setting('star') ?? {};
    if (!account) throw new ApiError(409, '여기서 누른 스타가 없습니다.');
    const who = await this.run(['user', '--jq', '.login']);
    if (who.code !== 0 || who.stdout.trim() !== account || (await this.run(['--silent', '-X', 'DELETE', STARRED])).code !== 0)
      throw new ApiError(502, '스타를 취소하지 못했습니다. GitHub에서 직접 취소해 주세요.');
    this.store.setSetting('star', { done: 'never' });
    return { starred: false };
  }
}

export const isStarAnswer = (value: unknown): value is StarAnswer => ['star', 'later', 'never', 'opened', 'undo'].includes(value as string);
