/** Who is signed in. */
export interface Account { name: string; email?: string; picture?: string; owner: boolean }

/** What the first screen needs before anyone is signed in. */
export interface Door {
  /** Who this device is already known as: the person at this Mac, or the Tailscale account of the device. One press signs them in. */
  known?: Account;
  google: boolean;
  /** Boards are shared, so someone may come with an invitation. */
  invited: boolean;
  /** The computer that keeps the boards. */
  server: { name: string; form: 'laptop' | 'desktop' | 'cloud' };
}

export interface SignedIn { token: string; account: Account }
