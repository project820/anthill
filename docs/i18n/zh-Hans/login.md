# 公共登录服务器

公共登录服务器统一处理 Google 登录，每套 Anthill 安装都可以直接使用。服务器只把核实后的姓名、邮箱和头像地址交给发起登录的 Anthill，不保存任何信息。它没有额外依赖。

默认地址是 `https://anthill-login.vercel.app`。只有在 project820 许可你自行运行服务器并按第 1 步修改文件后，才能执行以下步骤。

## 部署到自己的服务器

1. 部署到 Vercel 以外的平台时，请修改隐私声明中的托管服务商名称。`public/google….html` 用于向 Google 验证默认地址的所有权，请删除该文件。
2. 在 Google Cloud 中创建类型为 **网页应用** 的 OAuth 客户端。在已获授权的重定向 URI 中添加 `https://<你的地址>/google/callback`。授权范围只需 `openid`、`email` 和 `profile`。
3. 在 Vercel 中从此仓库创建项目，将 Root Directory 设为 `login`。其余配置由 `vercel.json` 指定。
4. 设置以下四个 Production 环境变量，然后部署。隐私页面显示的联系邮箱填入 `LOGIN_CONTACT`。留空时，页面会链接到 project820 的 GitHub 主页。

| 名称 | 值 |
|---|---|
| `GOOGLE_CLIENT_ID` | 以 `….apps.googleusercontent.com` 结尾的客户端 ID |
| `GOOGLE_CLIENT_SECRET` | 客户端密钥 |
| `LOGIN_SEAL_KEY` | 32 个随机字节经 base64url 编码后的值 |
| `LOGIN_ORIGIN` | `https://<你的地址>`，末尾不加 `/` |

用以下命令生成 `LOGIN_SEAL_KEY`。

```sh
node -e "console.log(crypto.randomBytes(32).toString('base64url'))"
```

5. 使用 `AFLOW_LOGIN_URL=https://<你的地址>` 启动 Anthill。

上表中的四项必填设置只要有一项缺失或格式不正确，服务器就会拒绝登录。此时日志只记录有问题的设置项名称。修改 `LOGIN_SEAL_KEY` 后，需要重新发起尚未完成的登录，先前核对过的地址也要重新确认。

## 在本机试用

需要 Node 22.18 或更高版本。将这四个值填入 `.env`，将 `LOGIN_ORIGIN` 设为 `http://localhost:4860`。`.env` 不会被提交到仓库。

```sh
cd login
node --env-file=.env start.ts
npm test
```

Safari 可能不会保存此服务器在 `http://localhost` 上发出的 Cookie。遇到这种情况可换一个浏览器验证。非 Vercel 服务器也可以直接运行 `start.ts`。它只监听 `127.0.0.1`，请在前面配置 HTTPS 代理。

测试使用模拟的 Google 服务，运行时不访问互联网。
