# 共用登入伺服器

共用登入伺服器集中處理 Google 登入，省去每套 Anthill 都要設定 Google 的步驟。它只會把驗證過的姓名、電子郵件地址和頭像網址交給發起登入的 Anthill，資料不會留存。伺服器沒有額外的相依套件。

預設位址是 `https://anthill-login.vercel.app`。請先取得 project820 的許可，確認可自行營運伺服器並依步驟 1 變更檔案，再執行以下步驟。

## 部署到自己的伺服器

1. 若不部署到 Vercel，請修改隱私權聲明中的代管服務商。移除 `public/google….html`，該檔案是 Google 用來驗證預設位址擁有者身分的。
2. 在 Google Cloud 建立 **網頁應用程式** OAuth 用戶端。將 `https://<你的網域>/google/callback` 加入已授權的重新導向 URI。範圍只需 `openid`、`email`、`profile`。
3. 在 Vercel 用這個儲存庫建立專案，將 Root Directory 設為 `login`。其餘設定由 `vercel.json` 提供。
4. 在 Production 設定下列 4 個環境變數後部署。隱私權頁面顯示的聯絡信箱填入 `LOGIN_CONTACT`。留空時，頁面會連結到 project820 的 GitHub 首頁。

| 名稱 | 值 |
|---|---|
| `GOOGLE_CLIENT_ID` | 以 `….apps.googleusercontent.com` 結尾的用戶端 ID |
| `GOOGLE_CLIENT_SECRET` | 用戶端密碼 |
| `LOGIN_SEAL_KEY` | 將 32 個隨機位元組編碼為 base64url 後的值 |
| `LOGIN_ORIGIN` | `https://<你的網域>`，結尾請省略 `/` |

用下列指令產生 `LOGIN_SEAL_KEY`。

```sh
node -e "console.log(crypto.randomBytes(32).toString('base64url'))"
```

5. 設定 `AFLOW_LOGIN_URL=https://<你的網域>` 後啟動 Anthill。

上表的四項必要設定只要有一項缺漏或格式錯誤，伺服器就會拒絕登入。此時紀錄中只會列出有問題的設定名稱。更換 `LOGIN_SEAL_KEY` 後，進行中的登入須重新操作。先前確認過的位址也會再確認一次。

## 在本機執行

需要 Node 22.18 以上版本。將 4 個值寫入 `.env`，並將 `LOGIN_ORIGIN` 設為 `http://localhost:4860`。`.env` 不會提交到儲存庫。

```sh
cd login
node --env-file=.env start.ts
npm test
```

Safari 有時不會儲存在 `http://localhost` 使用這個伺服器的 Cookie。遇到這種情況時，可用其他瀏覽器驗證。也能在 Vercel 以外的伺服器直接執行 `start.ts`。由於只會接收來自 `127.0.0.1` 的連線，請在前面加上 HTTPS 代理伺服器。

測試採用模擬的 Google 服務，不會連上網際網路。
