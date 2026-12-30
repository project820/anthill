# Shared sign-in service

The shared sign-in service handles Google sign-in so each Anthill installation can use it without separate Google setup. It stores nothing and only passes the verified name, email address, and profile picture URL to the Anthill instance that started sign-in. The service has no dependencies.

The default address is `https://anthill-login.vercel.app`. Follow these steps only if project820 has authorized both running your own service and making the file changes in step 1.

## Host your own service

1. If you use a host other than Vercel, update the hosting provider's name in the privacy notice. Remove `public/google….html`, which verifies the default domain's ownership with Google.
2. In Google Cloud, create an OAuth client with application type **Web application**. Add `https://<your-domain>/google/callback` to **Authorized redirect URIs**. Use only the `openid`, `email`, and `profile` scopes.
3. In Vercel, create a project from this repository and set **Root Directory** to `login`. The remaining settings come from `vercel.json`.
4. Set the four environment variables for Production and deploy. Set `LOGIN_CONTACT` to the contact email shown on the privacy page. If you leave it empty, the page links to project820 on GitHub.

| Name | Value |
|---|---|
| `GOOGLE_CLIENT_ID` | The client ID ending in `….apps.googleusercontent.com` |
| `GOOGLE_CLIENT_SECRET` | The client secret |
| `LOGIN_SEAL_KEY` | 32 random bytes encoded as base64url |
| `LOGIN_ORIGIN` | `https://<your-domain>` without a trailing slash |

Generate `LOGIN_SEAL_KEY` with this command.

```sh
node -e "console.log(crypto.randomBytes(32).toString('base64url'))"
```

5. Start Anthill with `AFLOW_LOGIN_URL=https://<your-domain>`.

If any of the four required settings in the table is missing or malformed, the service refuses sign-ins. In that case it logs only the names of the affected settings. Changing `LOGIN_SEAL_KEY` requires users to restart sign-ins in progress and confirm previously verified addresses again.

## Run locally

Use Node 22.18 or later. Put the four values in `.env` and set `LOGIN_ORIGIN` to `http://localhost:4860`. The repository excludes `.env`.

```sh
cd login
node --env-file=.env start.ts
npm test
```

Safari can decline to store this service's cookies at `http://localhost`. Use another browser if that happens. You can run `start.ts` on a host other than Vercel. The server listens only on `127.0.0.1`, so put an HTTPS proxy in front of it.

The tests use a mock Google service and make no requests over the internet.
