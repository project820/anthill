import type { AppLocale } from './locale.ts';
import { tr } from './messages.ts';

/** What a person agrees to. Everything that decides what happens is in here. */
export type ConfirmAbout =
  | { kind: 'command'; flow: string; board: string; run: string; rev: number; node: string; step: string; visit: number; hash: string; line: string; folder: string; machine: string; mac: string; always: boolean }
  | { kind: 'allow'; automation: string; flow: string; board: string; node: string; step: string; hash: string; line?: string; machine: string; mac: string }
  | { kind: 'share'; flow: string; board: string }
  | { kind: 'invite'; flow: string; board: string; name: string }
  | { kind: 'device.add'; device: 'mac' | 'passkey'; name: string; machine?: string; credential?: string; key?: string }
  | { kind: 'device.remove'; id: string; name: string }
  | { kind: 'pass' };
/** The very text that is signed: JSON.stringify of this. */
export interface ConfirmText { v: 1; app: 'anthill'; server: string; id: string; until: number; about: ConfirmAbout }
export interface ConfirmWay { device: string; kind: 'mac' | 'passkey'; name: string; here?: true; online: boolean; /** What a screen puts in allowCredentials. */ credential?: string }
export interface ConfirmAsk { id: string; until: number; about: ConfirmAbout; challenge: string; ways: ConfirmWay[] }
export interface ConfirmDevice { id: string; kind: 'mac' | 'passkey'; name: string; added_at: string; used_at?: string; here?: true; online?: boolean }
export interface ConfirmState {
  devices: ConfirmDevice[];
  /** Whether a device can be added right now, and why not. */
  add: 'first' | 'known' | 'closed';
  open_until?: number;
  /** The Mac this screen is on, where the server knows it. */
  here?: { machine: string; name: string; can: boolean };
  /** Whether this address can hold a passkey. */
  passkey: boolean;
}
export type ConfirmCode = 'busy' | 'paused' | 'cancelled' | 'timeout' | 'tools' | 'enclave' | 'old' | 'missing' | 'failed';
/** What the window of a Mac says. Made on that Mac, from the text it signs. */
export function confirmReason(about: ConfirmAbout, locale: AppLocale): string {
  const say = (source: string, ...args: string[]) => tr(locale, source, ...args);
  const show = confirmLabel;
  switch (about.kind) {
    case 'command':
    case 'allow': {
      const action = about.kind === 'allow' ? '자동으로 실행하도록 허용할까요?' : about.always ? '이 명령을 항상 허용할까요?' : '이 명령을 한 번 실행할까요?';
      const line = about.line && show(about.line);
      return [say(action), show(about.board) + ' · ' + show(about.step), show(about.mac), line,
        about.kind === 'command' && show(about.folder), line?.endsWith('…') && say('전체 명령은 화면에서 확인하세요.')].filter(Boolean).join('\n');
    }
    case 'share': return say('‘{0}’ 보드를 공유할까요?', show(about.board));
    case 'invite': return say('‘{0}’ 보드에 {1} 님을 초대할까요?', show(about.board), show(about.name));
    case 'device.add': return say('‘{0}’ 기기에서 승인을 받도록 할까요?', show(about.name));
    case 'device.remove': return say('승인 기기에서 ‘{0}’을 뺄까요?', show(about.name));
    case 'pass': return say('이 화면에서 12시간 동안 결과를 승인할 수 있게 할까요? 명령은 따로 확인합니다.');
    default: throw new Error('old');
  }
}

export function confirmLabel(value: string): string {
  const chars = Array.from(value.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, ch => '\\u{' + ch.codePointAt(0)!.toString(16) + '}'));
  return chars.length > 200 ? chars.slice(0, 200).join('') + '…' : chars.join('');
}
