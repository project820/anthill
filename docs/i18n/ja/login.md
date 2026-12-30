# 共用ログインサーバー

Anthill をインストールするたびに Google の設定をせずに済むよう、Google ログインを一か所で受け付けるサーバーです。データは保存せず、確認した名前、メールアドレス、プロフィール画像の URL をログイン元の Anthill に渡します。外部依存パッケージはありません。

既定のアドレスは `https://anthill-login.vercel.app` です。以下の手順は、自分のサーバーの運用と手順 1 のファイル変更の両方について、project820 の許可を得た場合にのみ行ってください。

## 自分のサーバーにデプロイする

1. Vercel 以外の環境にデプロイする場合は、プライバシーに関する案内のホスティング事業者名を変更します。`public/google….html` は既定のアドレスの所有権を Google に証明するファイルなので、削除します。
2. Google Cloud で **ウェブ アプリケーション** 用の OAuth クライアントを作成します。承認済みのリダイレクト URI に `https://<自分のアドレス>/google/callback` を追加します。使うスコープは `openid`、`email`、`profile` です。
3. Vercel でこのリポジトリからプロジェクトを作り、Root Directory を `login` に設定します。残りの設定は `vercel.json` にあります。
4. Production 環境に次の 4 つの環境変数を設定し、デプロイします。案内ページに表示する問い合わせ用のメールアドレスは `LOGIN_CONTACT` に設定します。空のままにすると、project820 の GitHub ページへのリンクを表示します。

| 名前 | 値 |
|---|---|
| `GOOGLE_CLIENT_ID` | `….apps.googleusercontent.com` で終わるクライアント ID |
| `GOOGLE_CLIENT_SECRET` | クライアント シークレット |
| `LOGIN_SEAL_KEY` | ランダムな 32 バイトを base64url でエンコードした値 |
| `LOGIN_ORIGIN` | `https://<自分のアドレス>`。末尾に `/` は付けません。 |

`LOGIN_SEAL_KEY` は次のコマンドで生成します。

```sh
node -e "console.log(crypto.randomBytes(32).toString('base64url'))"
```

5. Anthill を `AFLOW_LOGIN_URL=https://<自分のアドレス>` で起動します。

上の表の 4 つの必須設定に漏れや形式の誤りがあると、ログインを受け付けません。その場合、ログには該当する設定名だけが残ります。`LOGIN_SEAL_KEY` を変えると、途中だったログインをやり直す必要があります。確認済みのアドレスも再確認します。

## 手元のコンピューターで試す

Node 22.18 以降が必要です。4 つの値を `.env` に書き、`LOGIN_ORIGIN` を `http://localhost:4860` に設定します。`.env` はコミットの対象外です。

```sh
cd login
node --env-file=.env start.ts
npm test
```

Safari は `http://localhost` でこのサーバーの Cookie を保存しない場合があります。その場合は別のブラウザーで確認してください。Vercel 以外のサーバーでも `start.ts` をそのまま起動できます。`127.0.0.1` でのみリクエストを受け付けるため、手前に HTTPS プロキシを置いてください。

テストでは Google の模擬サーバーを使います。インターネットへのリクエストは送りません。
