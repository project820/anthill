/** @jsxRuntime automatic */
import type { ReactNode } from 'react';

/** One setting: what it is on the left, how to change it on the right. */
export function SettingRow({ name, hint, children }: { name: string; hint?: ReactNode; children?: ReactNode }) {
  return <div className="setting-row"><div className="setting-copy"><h4>{name}</h4>{hint && <p>{hint}</p>}</div>{children && <div className="setting-control">{children}</div>}</div>;
}
