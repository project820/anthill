# 공용 로그인 서버

설치한 Anthill마다 Google 설정을 하지 않도록, Google 로그인을 한곳에서 대신 받는 서버다. 아무것도 저장하지 않고, 확인한 이름과 이메일과 사진 주소를 로그인을 시작한 Anthill로 넘기기만 한다. 의존성은 없다.

기본 주소는 `https://anthill-login.vercel.app`이다. 아래 절차는 project820이 자체 서버 운영과 1단계의 파일 변경을 허락한 경우에만 따른다.

## 자기 서버에 올리기

1. Vercel이 아닌 곳에 올리면 개인정보 안내의 호스팅 회사 이름을 바꾼다. `public/google….html`은 기본 주소의 소유자를 Google에 확인하는 파일이므로 지운다.
2. Google Cloud에서 **웹 애플리케이션** OAuth 클라이언트를 만든다. 승인된 리디렉션 URI에 `https://<내 주소>/google/callback`을 넣는다. 범위는 `openid`, `email`, `profile`만 쓴다.
3. Vercel에서 이 저장소로 프로젝트를 만들고 Root Directory를 `login`으로 정한다. 나머지는 `vercel.json`이 정한다.
4. Production 환경변수 네 개를 넣고 배포한다. 안내 화면에 보일 문의 이메일은 `LOGIN_CONTACT`에 넣는다. 비워 두면 project820의 GitHub 주소가 나온다.

| 이름 | 값 |
|---|---|
| `GOOGLE_CLIENT_ID` | `….apps.googleusercontent.com`으로 끝나는 클라이언트 ID |
| `GOOGLE_CLIENT_SECRET` | 클라이언트 보안 비밀번호 |
| `LOGIN_SEAL_KEY` | 임의의 32바이트를 base64url로 적은 값 |
| `LOGIN_ORIGIN` | `https://<내 주소>`. 끝에 `/`를 붙이지 않는다 |

`LOGIN_SEAL_KEY`는 이렇게 만든다.

```sh
node -e "console.log(crypto.randomBytes(32).toString('base64url'))"
```

5. Anthill을 `AFLOW_LOGIN_URL=https://<내 주소>`로 켠다.

위 표의 필수 설정 네 개 중 하나라도 없거나 형식이 틀리면 로그인을 받지 않는다. 이때 로그에는 해당 설정 이름만 남는다. `LOGIN_SEAL_KEY`를 바꾸면 진행 중이던 로그인은 다시 해야 하고, 확인했던 주소도 한 번 더 확인한다.

## 이 컴퓨터에서 켜 보기

Node 22.18 이상이 필요하다. 네 값을 `.env`에 적고 `LOGIN_ORIGIN`은 `http://localhost:4860`으로 한다. `.env`는 커밋되지 않는다.

```sh
cd login
node --env-file=.env start.ts
npm test
```

Safari는 `http://localhost`에서 이 서버의 쿠키를 저장하지 않을 수 있다. 그러면 다른 브라우저로 확인한다. Vercel이 아닌 서버에서도 `start.ts`를 그대로 켤 수 있다. `127.0.0.1`에서만 받으므로 앞에 HTTPS 프록시를 둔다.

시험은 가짜 Google을 쓴다. 인터넷에 요청을 보내지 않는다.
