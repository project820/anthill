# Agentic Flow MVP 계약 (v0.1, 2026-11-23)

목적: 사용자가 그린 플로우를 Codex와 Claude Code가 그 순서대로 수행하고, 노드·선 주석을 LLM이 읽고 수정안을 내며, 여러 창과 에이전트가 실시간으로 함께 편집하는 로컬 앱. 이 Mac에서 혼자 쓴다. 서버는 127.0.0.1에만 연다.

공통 타입과 순수 함수는 `packages/core`에 있다: `FlowDoc`, `Op`, `applyOps`, `executableDoc`, `lint`, `validate`, `toStrictSchema`, `evalRule`, `renderTemplate`, `newId`, 메시지 타입 `ClientMsg`/`ServerMsg`, `Thread`, `AssistantMessage`, `AssistantProposal`, `AssistantQuestion`, `Run*`, `StepPacket`.
import는 `import { ... } from '@aflow/core'`.

## 0. 데이터 모델

`FlowDoc`은 플로우 설정(`flow`)과 노드(`nodes`), 선(`edges`)을 보관한다.

| 필드 | 저장 규칙 |
|---|---|
| `flow.mode` | `agentic`은 실행 흐름이다. `concept`은 개념을 정리하는 문서다. 생략하면 `agentic`을 사용한다. |
| `flow.arrange` | `auto`는 `parent`와 `order`로 자동 배치한다. `free`는 저장한 좌표를 사용한다. 생략하면 `auto`를 사용한다. |
| `flow.theme`, `flow.canvas` | 테마 ID와 캔버스 색·격자를 저장한다. 생략하면 기본 테마와 해당 테마의 캔버스 설정을 사용한다. |
| `node.style` | 채움색, 테두리, 글자, 도형 등 노드 외형을 저장한다. 지정한 값으로 테마 기본값을 덮어쓴다. |
| `flow.styles` | 이름과 대상 유형을 가진 스타일 견본을 저장한다. 견본을 적용하면 그 값을 노드나 선의 `style`에 복사한다. |
| `flow.edge_types`, `edge.type` | 선 유형은 `id`, `name`, `description`, `style`, `exec`를 저장한다. 선의 `type`에 해당 유형 ID를 넣는다. |
| `edge.style`, `edge.description` | 선 외형과 설명을 저장한다. 외형은 테마, 유형, 개별 선 순으로 덮어쓴다. |
| `node.inputs`, `node.outputs` | 포트의 `id`와 `label`을 저장한다. 필요하면 `description`과 `schema`를 함께 둔다. |
| `edge.source_port`, `edge.target_port` | 출발·도착 포트 ID를 저장한다. 생략하면 해당 면에 선언한 첫 포트를 사용한다. |
| `node.gate` | 게이트의 논리 `or` 또는 `and`를 저장한다. 생략하면 `or`로 처리한다. |
| `node.group`, `collapsed`, `w`, `h` | 소속 그룹 ID와 그룹의 접힘 상태, 펼쳤을 때의 크기를 저장한다. 그룹 내부 노드의 `x`, `y`는 그룹 왼쪽 위 기준 상대 좌표다. |
| `node.link` | 그룹 노드 전용. `{flow: 원본 보드 ID}`만 저장한다. 안의 내용은 볼 때와 실행할 때 원본에서 읽어 `그룹ID--노드ID`로 펼친다. 그 이름으로 시작하는 항목이 이미 있으면 `-`를 더 붙인다. `concept` 보드에만 넣는다. 자기 자신, 되돌아오는 링크, 없는 보드는 거절한다. 이 보드에서 지웠던 링크를 되돌릴 때는 원본이 없어도 받는다. 여섯 겹, 노드 5,000개까지 펼친다. `w`, `h`는 마지막으로 저장한 크기다. 원본의 크기가 바뀌면 다음 편집 때 새로 저장한다. |
| `node.model`, `effort`, `skills` | 에이전트 노드와 규칙 없는 분기의 모델 ID, 추론 강도, 스킬 이름 배열을 저장한다. 빈 문자열은 검사 오류로 표시한다. |

입·출력 목록이 비어 있으면 각각 `in`, `out`을 사용한다. 같은 방향의 포트 ID는 고유해야 한다. `agentic` 모드에서 입력 포트에 `required: true`를 지정하면 들어오는 선이 필요하다. 그룹의 필수 입력 포트에는 바깥 유입선이 필요하다. 출력 포트는 분기·승인 결과에 해당하는 `when` 값을 지정할 수 있다. 포트 스키마는 에이전트가 읽는 정의로 전달한다. 단계 출력 검증은 기존 `output_schema` 계약을 따른다.

그룹 소속은 배치 트리의 `parent`와 별개다. 그룹을 먼저 추가한 뒤 소속 노드를 추가한다. 존재하는 그룹만 가리킬 수 있으며 소속 순환을 허용하지 않는다. 그룹을 삭제하거나 다른 종류로 바꾸면 직접 소속된 노드를 기존 상위 그룹으로 올린다. 각 노드에 제거된 그룹의 `x`, `y`를 더해 화면 위치를 유지한다. 시작·끝 노드는 그룹 밖에 둔다. 실행선이 그룹 경계를 넘을 때는 그룹 포트를 거친다. 설명용 선은 그룹 경계를 자유롭게 넘을 수 있다.

`node.update`와 `edge.update`의 선택 필드에 `null`을 주면 해당 필드를 지운다. `edge.add`와 `edge.update`는 `source_port`, `target_port`, `when`, `type`, `description`의 빈 문자열을 저장하지 않는다.

`flow.update`는 지정한 설정만 갱신한다. `theme`, `canvas`, `styles`, `edge_types`, `mode`, `arrange`에 `null`을 주면 해당 설정을 지운다.

### 0.1 개념 모드 검사

`concept` 모드에서도 선 양 끝과 배치 트리의 부모가 존재해야 한다. 그룹 소속, 소속 순환, 빈 그룹, 그룹 내부의 시작·끝 노드도 검사한다. 게이트 값과 중복 포트 ID를 검사한다. 노트에 닿는 선과 설명용 선(`exec: false`)을 제외한 선은 그룹 경계와 포트 양면 연결, 포트 ID도 검사한다.

아래 실행 규칙은 `agentic` 모드에만 적용한다.

| 실행 규칙 | 코드 |
|---|---|
| 시작·끝 개수와 연결 방향 | `start_count`, `no_end`, `start_incoming`, `end_outgoing` |
| 초안 노드와 설명 노드의 선 | `draft_node`, `note_edges` |
| 실행 노드 연결과 합류 | `no_incoming`, `no_outgoing`, `missing_join` |
| 실행 명령과 담당 에이전트 | `task_no_run`, `agent_missing` |
| 분기 규칙과 결과값 | `no_outcomes`, `bad_rule`, `decision_no_rule`, `when_missing`, `when_unknown`, `outcome_uncovered` |
| 승인 경로 | `approval_when`, `approval_no_approved`, `approval_no_rejected` |
| 실행선과 포트의 조건·필수 연결 | `when_not_allowed`, `port_when_ignored`, `port_required` |
| 시작부터 끝까지의 도달성과 반복 상한 | `unreachable`, `dead_end`, `unbounded_cycle` |

## 1. 서버 (packages/server)

- 실행: `node --disable-warning=ExperimentalWarning --import tsx packages/server/src/main.ts` (루트 `npm start`). Node 22.13+ 내장 `node:sqlite`(DatabaseSync)를 쓴다. 외부 DB 의존성 금지.
- 환경 변수: `AFLOW_PORT`(기본 4848), `AFLOW_DATA`(기본 `<repo>/app/data`), `AFLOW_HOST`(기본 127.0.0.1), `AFLOW_DEV_ORIGIN`(개발 서버의 Origin, 기본 미설정), `AFLOW_ASSISTANT_AGENT`(어시스턴트 최초 기본 에이전트, 기본 `codex`), `AFLOW_OPENCODEX_URL`(기본 `http://127.0.0.1:10100/v1`), `AFLOW_TAILNET_ORIGIN`(Tailscale serve 주소, 기본 미설정), `AFLOW_TAILNET_USERS`(그 주소로 들어올 수 있는 Tailscale 로그인, 쉼표 구분, 기본은 같은 tailnet 모두), `AFLOW_NAME`(실행할 곳에 보일 서버 이름, 기본은 이 Mac의 이름), `AFLOW_OWNERS`(주인의 이메일, 쉼표 구분), `AFLOW_LOGIN_URL`(공용 로그인 서버, 기본 `https://anthill-login.vercel.app`, `0`이면 끔).
- 보드는 서버 한 곳이 저장한다. 실행 하나는 컴퓨터 한 대가 끝까지 가진다. 서버가 기본이고, 보드마다 더한 Mac을 고를 수 있다. 더한 Mac은 `packages/server/src/machine-main.ts`를 돌리고 서버로 나가는 소켓 하나를 연다. 서버가 그 Mac으로 들어가는 연결은 없다.
- HTTP와 WebSocket은 루프백 Host만 받는다. `AFLOW_TAILNET_ORIGIN`을 정했을 때만 그 주소로 온 Tailscale serve 요청을 더 받는다. `AFLOW_TAILNET_USERS`가 있으면 Tailscale이 알려 준 로그인이 목록에 있는 요청만 받는다. 없으면 로그인한 사람을 가리지 않는다. 요청에 Origin이 있으면 실제 리슨 주소의 스킴과 포트가 일치해야 한다. `localhost`, `127.0.0.1`, `[::1]`은 같은 호스트로 처리한다. 개발 Origin은 `AFLOW_DEV_ORIGIN`에 지정한 루프백 주소만 별도로 허용한다.
- 정적 파일: `packages/web/dist`가 있으면 `/`에서 제공한다(SPA fallback index.html).
- 같은 출처의 웹 화면은 로그인한 뒤 보드와 발상 기록을 편집한다. 브라우저 요청은 `X-Anthill-Desktop`과 Fetch Metadata 및 출처로 구분하고, 로그인하지 않았으면 401이다. 이 Mac의 프로그램(MCP 등)이 루프백으로 보내는 요청은 로그인 없이 받는다. 이 검사는 같은 컴퓨터의 다른 프로세스를 인증하지 않는다. 잠금 설정이 있는 설치와 실험실에는 적용하지 않는다.
- 로그인은 계정 단위다. 토큰은 `s_`와 임의 32바이트이고 머리글 `X-Human-Token`으로 보낸다. DB에는 해시만 두고, 마지막으로 쓴 때부터 90일 뒤에 지운다. 주소와 로그에 인증값을 넣지 않는다.
- 주인은 `AFLOW_OWNERS`, 이 Mac의 Tailscale 계정(`AFLOW_TAILNET_ORIGIN`이 있을 때), 이 Mac에서 처음 Google로 들어온 계정 순서로 정한다. 이 Mac에서 한 번 눌러 들어온 사람은 언제나 주인이다. 프로젝트 파일 접근, 명령 승인, 실행할 Mac과 공유 관리는 주인만 한다. 보드 삭제는 공유를 켜기 전이면 로그인한 다른 사람도 된다.
- Google 로그인은 공용 로그인 서버(`login/`)가 대신 받는다. Anthill은 state와 verifier를 만들고 challenge만 보낸다. 돌아온 표와 verifier를 `POST <공용 주소>/token`으로 바꿔 이름, 이메일, 사진을 받는다. 공용 서버는 아무것도 저장하지 않는다.
- 개발 편의: `AFLOW_HUMAN_TOKEN` 환경 변수가 있으면 그 값을 토큰으로 쓴다(테스트용).
- actor: 요청 헤더 `x-actor`(예: "me", "codex", "claude"), 없으면 "anonymous".
- 모든 응답은 JSON. 오류는 `{ "error": "메시지" }`와 4xx/5xx.

### 1.1 저장

앱 데이터는 `<data>/aflow.db`에 저장한다. 서버는 초기화 전에 `<data>/aflow.lock.db`의 SQLite 잠금을 잡는다. 같은 디렉터리를 쓰는 다른 서버가 있으면 한국어 오류와 함께 시작을 거부한다. 잠금은 정상 종료와 강제 종료 모두에서 해제된다.

테이블은 아래 정보를 보존한다.
- flows(id, title, layout, rev, created_at, updated_at)
- flow_settings(flow_id, json) — 테마, 캔버스, 스타일 견본, 선 유형, 모드, 배치 방식을 저장한다.
- nodes(flow_id, id, json) / edges(flow_id, id, json) — FlowNode·FlowEdge를 JSON으로 저장해도 된다.
- oplog(flow_id, rev, actor, ops_json, ts) — 모든 편집 연산 기록(감사·되감기용).
- oplog_effects(flow_id, rev, effects_json) — 노드 삭제나 그룹 종류 변경으로 생긴 연쇄 편집을 기록한다. 제안 충돌 검사에 사용한다.
- oplog_sources(flow_id, rev, source, talk) — 화면이 아닌 손님이나 프로그램이 한 편집과 그 대화를 기록한다. 함께 보는 대화에 사람의 편집만 알리는 데 쓴다.
- threads(id, flow_id, json) — Thread 전체를 JSON으로 저장해도 된다.
- assistant_messages(flow_id, id, json, created_at) — 어시스턴트 대화와 제안 상태를 저장한다. 플로우를 삭제하면 대화도 삭제한다.
- runs(id, flow_id, flow_rev, status, inputs_json, snapshot_json, created_by, created_at, updated_at)
- steps(run_id, node_id, visit, json), approvals(run_id, node_id, visit, json), run_events(run_id, seq, json)
- pending_joins(run_id, node_id, visit, from_json) — 합류가 기다리는 동안 실제 도착을 보관한다. 이전 행에는 출처가 없다.
- effects(key PRIMARY KEY, run_id, node_id, visit, status 'reserved'|'done'|'unknown'|'released', result_json, ts)
- trusted(flow_id, node_id, command_hash, argv·cwd·파일 동일성). 세 키의 조합으로 저장한다.
- agent_receipts — 서브마린의 제안과 저장, 되돌리기 결과를 남긴다.
- machines — 더한 Mac의 이름, 키의 해시, 처음 연결한 자료 폴더의 번호, 마지막 연결 시각, 모델과 스킬 목록. 키 원문은 저장하지 않는다.
- board_places(flow_id, machine_id) — 서버가 아닌 Mac이 맡은 보드.
- runs_away(run_id, machine_id, order_json, stop_by, over, ended) — 다른 Mac이 가진 실행. `ended`는 그 Mac에서 몇 번째로 끝났는지다.
- taken(run_id, kept, allowed_json, ended), machine_self(key, json) — 더한 Mac의 자료에만 있다. 받은 실행과 서버가 저장했다고 답한 번호, 이 Mac의 번호와 끝난 실행의 수를 남긴다.
- confirm_devices — 승인 기기의 이름, 종류, 공개 열쇠, 더한 때와 마지막으로 쓴 때. 비밀 열쇠는 그 Mac의 Secure Enclave나 휴대폰에만 있다.
- confirm_state(key, json) — 서버 번호와 첫 등록을 받는 마감 시각.
- talks(id, program, created_at, opened_at), sketches(flow_id, talk_id, at, summary, kept_at) — 대화와 그 대화가 그린 임시 보드. `kept_at`이 있으면 일반 보드다.
- fold_boundaries — 보드마다 그룹을 접은 때를 남긴다. 접기 전의 대화를 서브마린에 보내지 않는 데 쓴다.
- 첫 실행 때 보드를 넣지 않는다. 화면이 새 보드와 따라 해보기를 권한다.

### 1.2 HTTP API (prefix /api)

플로우·편집
- `GET /api/flows` → `{flows: Flow[]}`
- `POST /api/flows` body `{title, mode?: 'agentic'|'concept', sketch?: boolean|string, summary?}` → `{doc: FlowDoc, url}`. `sketch`가 참이면 `X-Anthill-Talk`의 대화 그림으로 만든다. 대화 번호를 직접 줄 수도 있다. 번호를 모르면 409와 최근 대화 다섯(`recent`)을 반환한다. `summary`는 한 줄에 200자까지다. `url`은 요청이 온 주소의 보드 링크다. 기본 `agentic`은 시작·끝과 선 1개를 생성한다. `concept`은 제목이 '주제'인 `draft` 노드 하나를 생성한다.
- `GET /api/flows/:id` → `{doc: FlowDoc, threads: Thread[], lint: LintResult, expected_links?}`. `expected_links`는 링크가 있는 보드를 주인이나 에이전트가 읽을 때만 담는다. 실행을 시작할 때 그대로 보낸다.
- `DELETE /api/flows/:id` (사람 또는 개인 보드 창) → `{ok:true}`
- `GET /api/flows/:id/links?with=<flowId>` (주인 또는 로그인한 화면) → `{boards, quotedBy}`. `boards`는 이 보드가 링크한 보드를 여러 겹까지 모은 것이다. 볼 수 없으면 `null`이다. 각 보드는 `{title, rev, version, doc, runDoc?}`이다. `version`은 원본에서 나눈 브레인스토밍 상태의 번호다. `runDoc`은 실행할 문서가 `doc`과 다를 때만 담는다. `with`를 주면 그 보드도 함께 담는다. `quotedBy`는 이 보드를 링크한 보드이며, 직접 링크했으면 `direct`가 참이다. 편집자에게는 주지 않는다.
- `POST /api/flows/:id/ops` body `{ops: Op[], base_rev?: number}` → `{rev, doc}`. `applyOps`로 원자 적용, rev+1, oplog 기록, WebSocket으로 같은 flow 구독자에게 `{type:'ops',rev,ops,actor}` 방송. 실패하면 400. base_rev는 기록용(거부 조건 아님, 연산은 ID 기반이라 그대로 적용).
- 노드 삭제로 대상이 사라진 주석 스레드는 status를 'orphaned'로 바꾸고 threads 방송.
- `GET /api/flows/:id/lint` → LintResult
- `GET /api/flows/:id/history/:item` → `ItemHistory`. 노드나 선 하나의 `{created?, entries, more, moves, partial}`. oplog에서 읽으며 최근 200건까지 새 순서로 준다. 위치만 바꾼 기록은 `moves`에 센다. 편집자는 자기 보드에서 초대 이후 기록만 받고 `partial`이 참이다.
- `GET /api/flows/:id/oplog?since=<rev>` → `{entries:[{rev,actor,ops,ts}]}`

주석(스레드)
- `GET /api/flows/:id/threads` → `{threads}`
- `POST /api/flows/:id/threads` body `{target_type, target_id, anchor?, body, assignee?}` → `{thread}`. edge 대상이면 서버가 anchor.source/target/quote(label)을 채운다. node면 quote=title. base_rev=현재 rev.
- `POST /api/threads/:tid/messages` body `{body}` → `{thread}`
- `POST /api/threads/:tid/claim` body `{lease_s?: number}` (기본 600) → `{thread}`. status가 open이거나 임대 만료된 claimed일 때만. claimed_by=actor.
- `POST /api/threads/:tid/proposal` body `{ops: Op[], summary}` → `{thread}`. 현재 문서에 applyOps가 성공해야 하고, 결과 문서를 lint한다. 서버가 제출마다 고유한 `proposal_id`를 발급한다. checks=lint 결과. status='proposed', base_rev=현재 rev. applyOps 실패면 400(메시지 포함).
- `POST /api/threads/:tid/accept` (사람 전용) body `{proposal_id, op_indexes?: number[]}` → `{thread, rev}`. 선택한 연산만(없으면 전체) **최신 문서**에 적용해 다시 검사. 적용 실패면 409와 이유. 성공하면 편집 연산과 동일하게 rev 증가·oplog·방송, thread.status='applied', applied_rev 기록. 요청의 `proposal_id`가 현재 제안과 다르거나 이미 적용했으면 409.
- `POST /api/threads/:tid/reject` (사람 전용) body `{proposal_id, reason?}` → status='open', proposal=null, 메시지에 거절 사유 추가. 트랜잭션에서 현재 제안 ID를 대조하고 다르면 409.
- `POST /api/threads/:tid/resolve` (사람 전용) → status='resolved'.
- 스레드가 바뀔 때마다 `{type:'threads', threads:[thread]}` 방송.

플로우 어시스턴트

아래 경로의 `/assistant`는 `/api/flows/:id/assistant`를 뜻한다.

| 요청 | 본문 또는 쿼리 | 응답과 조건 |
|---|---|---|
| `POST /api/flows/:id/plan` | | `action`이 `polish`이면 `goal`을 다듬어 `{goal, asks}`를, `plan`이면 단계 구성 `{steps}`를 반환한다. `ids`를 주면 그 노드만 구성한다. 보드는 바꾸지 않는다. |
| `POST /api/flows/:id/outline` | | 긴 글을 펼칠 때 모델이 보태는 부분. `action`이 `survey`이면 갈래, `names`이면 조각 이름과 바꿔 볼 값, `grow`이면 세부, `links`이면 관계를 반환한다. 글은 최대 400,000자다. 보드는 바꾸지 않는다. |
| `GET /api/shelf`, `POST /api/shelf` | | 보드를 묶는 프로젝트와 고정한 보드를 읽고 고친다. POST의 `action`은 `create`, `rename`, `remove`, `move`, `pin` 중 하나다. `create`와 `move`는 `flow_ids`로 보드 여러 개(1,000개까지)를 함께 받는다. 없는 보드가 하나라도 있으면 아무것도 바꾸지 않는다. |
| `GET /api/search?q=` | | 보드 제목, 프로젝트 이름, 노드 제목과 내용에서 찾는다. |
| `GET /api/models` | | `{harnesses: {codex, claude, grok}, efforts, gateway}`를 반환한다. 각 하네스에 `models: [{id, label}]`이 있다. Codex의 `source`는 목록을 준 곳이며 `cli`, `opencodex`, `default` 가운데 하나다. `gateway`는 사용자가 고른 연결 방식(`cli` 또는 `opencodex`)이고 `PUT /api/settings`의 `gateway`로 바꾼다. `installed`는 이 Mac에 프로그램이 있는지 알린다. OpenCodex 목록은 5초, CLI 목록은 10분 캐시한다. OpenCodex가 꺼져 있으면 Codex CLI의 목록을 반환한다. 아무 데서도 받지 못하면 빈 목록과 `default`를 반환한다. |
| `GET /api/settings` | | `{assistant, favorites?, composer, imageEngine, mentions}`를 반환한다. `mentions`는 `{Codex, Claude}`마다 `{model, effort}`이고 @로 불렀을 때 답하는 모델이다. `composer`는 ‘AI 다듬기’와 ‘구성하기’를 맡는 모델, `imageEngine`은 새로 구성하는 단계의 기본 이미지 엔진이다. |
| `GET /api/engines` | | `{grok: {installed, ready}}`를 반환한다. 5초 캐시한다. |
| `GET /api/connections[?again=1]`, `POST /api/connections` | `{agent: 'codex', 'claude' 또는 'grok'}` | `{codex, claude, grok, proxy, models}`의 설치·로그인·등록 상태와 모델 수를 반환한다. 하네스마다 `tools`는 MCP 등록 상태이고 `skill`은 `none`, `ready`, `old`, `other` 가운데 하나다. `other`는 사용자가 직접 넣은 것이다. `again=1`은 모델 목록도 새로 읽는다. POST는 MCP와 스킬을 함께 등록한다. 등록 항목이 없거나, 이 앱의 등록인데 실행 파일이 사라졌을 때만 쓴다. 직접 넣은 것은 바꾸지 않는다. 실패하면 앞의 등록을 되돌린다. 공유를 켠 서버에서는 POST가 409이고, GET이 초대 키를 넣어 직접 실행할 명령을 `byHand`로 준다. 키 자리는 `YOUR_KEY`다. CLI가 출력한 원문은 응답에 넣지 않는다. |
| `GET /api/update`, `POST /api/update/check`, `POST /api/update/restart` | restart는 `{commit, stop_runs?}` | 로그인한 화면이나 주인 권한을 요구한다. `{state, version?, ready?, checkedAt?, error?, running}`을 반환한다. `state`는 `off`, `latest`, `preparing`, `ready`, `custom`, `failed`, `returned` 가운데 하나다. `commit`은 화면에 보인 `ready.commit`이다. 그사이 바뀌었으면 409를 돌려준다. 단계가 돌고 있으면 `stop_runs: true` 없이는 restart에 409를 돌려준다. 저장소 주소는 돌려주지 않는다. |
| `PUT /api/settings` | `{assistant?, favorites?, composer?, imageEngine?, mentions?}` | 로그인한 화면이나 주인 권한을 요구한다. SQLite `settings`에 저장하고 갱신된 설정을 반환한다. |
| `GET /api/skills` | | `{skills: [{name, description, path, source}]}`를 반환한다. 목록을 30초 캐시한다. |
| `GET /api/session` | | 로그인 없이 된다. `{known?, google, invited, server, account?}`를 반환한다. `known`은 이 기기를 이미 아는 계정이다. |
| `POST /api/session`, `DELETE /api/session` | `{}` | `known`으로 들어가 `{token, account}`를 받는다. 이 앱의 화면에서 온 요청만 받는다. DELETE는 지금 토큰만 끝낸다. |
| `POST /api/session/google`, `POST /api/session/google/finish` | `{}`, `{code, state}` | 앞은 옮겨 갈 `{url, state}`를, 뒤는 `{token, account}`를 반환한다. 들어올 수 없는 계정은 403이다. |
| `GET /api/machines` | | 로그인한 화면이나 주인 권한을 요구한다. `{machines, boards, address?, here?}`를 반환한다. `here`는 지금 보고 있는 기기다. `machines`의 첫 번째는 서버(`id: 'server'`)다. `boards`에는 서버가 아닌 Mac이 맡은 보드만 있다. `address`는 다른 Mac이 서버를 찾는 주소다. |
| `POST /api/machines/:id`, `DELETE /api/machines/:id` | `{name}` | 주인 권한을 요구한다. 빼면 그 Mac의 실행은 실패로 끝나고 폴더 연결이 풀리며 보드는 서버가 맡는다. |
| `POST /api/machine/join` | `{name}` | 이 Mac이나 주인의 Tailscale 계정으로 로그인한 기기에서 온 요청만 받는다. 새 Mac을 더하고 그 Mac이 쓸 키를 준다. `bin/aflow-machine join`이 부른다. |
| `POST /api/flows/:id/place` | `{machine}` | 로그인한 화면이나 주인 권한을 요구한다. 다른 Mac에 맡길 때는 주인 권한이 필요하다. 실행 중이거나 폴더가 연결된 보드는 409를 반환한다. |
| `GET /api/machine/*`, `POST /api/machine/files`, `PUT /api/machine/images/:run/:name` | | 더한 Mac이 `Authorization: Bearer <키>`로 부른다. 파일과 그림, 매일 백업을 주고받는다. |
| `GET /api/presence` | `flow_id?` | `{participants: [{actor, flow_id, flow_title, selection: [{kind, id, title}], has_cursor}]}`를 반환한다. 현재 연결과 선택 대상을 표시한다. |
| `GET /assistant` | | `{messages, busy}`를 반환한다. |
| `POST /assistant` | `{body, intent?, agent?, model?, effort?, answers?}` | 선택한 에이전트가 CLI를 실행하면 로그인한 화면이나 주인 권한을 요구한다. `{messages: [user, pending]}`을 즉시 반환한다. 진행 중이면 409를 반환한다. |
| `POST /assistant/:msgId/apply` | `{proposal_id, op_indexes?}` | 로그인한 화면이나 주인 권한을 요구한다. 현재 문서에 제안을 적용하고 `{message, rev, doc}`을 반환한다. 충돌하면 제안을 `stale`로 바꾸고 409를 반환한다. |
| `POST /assistant/:msgId/reject` | | 로그인한 화면이나 주인 권한을 요구한다. 제안을 `rejected`로 바꾸고 `{message}`를 반환한다. |
| `POST /assistant/:msgId/reply` | `{body, questions?, ops?, summary?, base_rev?}` | 수동 대기 요청을 완료하고 `{messages: [message]}`를 반환한다. `base_rev`에는 수동 에이전트가 읽은 문서 리비전을 보낸다. 생략하면 답변 시점 리비전을 쓴다. |
| `POST /assistant/cancel` | | 대기 요청을 `canceled`로 바꾼다. 실행 중인 CLI를 중단하고 `{messages}`를 반환한다. |
| `POST /assistant/clear` | | 로그인한 화면이나 주인 권한을 요구한다. 대화를 비우고 `{ok: true}`를 반환한다. 진행 중이면 409를 반환한다. |
| `GET /api/assistant/pending` | `flow_id?`, `wait?` (0~600초, 기본 0초) | `{requests: [{message, messages, answers, doc, lint}]}`를 반환한다. 수동 대기 요청이 없으면 `wait` 동안 기다린다. 요청 없이 시간이 끝나면 빈 배열을 반환한다. |

`intent`는 `draft`, `tidy`, `chat` 중 하나다. 생략하면 `chat`으로 처리한다. `agent`는 `codex`, `claude`, `manual` 중 하나다. `answers`에는 질문 ID와 답변 문자열을 보낸다. `manual` 요청은 MCP 답변 또는 취소까지 대기한다. 수동 대기는 서버를 다시 시작해도 보존한다.

같은 에이전트에서 생략한 `model`, `effort`는 저장한 설정을 따른다. 에이전트를 바꾸면 생략한 값은 `null`이다. `null`은 CLI 기본값을 사용한다. 메시지에는 요청에 사용한 `model`과 `effort`를 기록한다.

스킬 목록은 프로젝트 `.agents/skills`와 홈의 `.codex/skills`, `.agents/skills`, `.claude/skills`를 읽는다. 각 디렉터리와 그 안의 `.system` 바로 아래에서 `SKILL.md`를 찾는다. 심볼릭 링크를 따라가며, 같은 이름도 출처별로 표시한다. 단계 실행은 프로젝트, 담당 하네스, 나머지 목록 순서로 이름을 해석한다. 패킷에는 찾은 `skills: [{name, path}]`와 찾지 못한 이름(`missing_skills`)을 담는다.

질문은 `{id, text, options, node_id}`를 저장한다. 관련 노드가 없으면 `node_id`는 `null`이다. 제안에는 연산, 요약, 생성할 때 검사한 리비전과 lint 결과를 저장한다. 적용하면 편집 로그와 리비전을 갱신하고 `ops`를 방송한다. 리비전이 달라도 선택한 연산을 현재 문서에 적용할 수 있으면 반영한다. 적용에 실패하면 제안을 `stale`로 바꾼다. 이때 409와 '문서가 바뀌어 제안을 적용할 수 없습니다. 다시 요청해 주세요.'를 반환한다.

실행
- `POST /api/flows/:id/runs` body `{inputs?: object, expected_rev?: number, expected_links?: object}` → `{run: RunDetail}`. `concept` 보드는 실행용 모습(`runView`)으로 바꿔 검사하고 실행한다. 시작과 끝은 자동으로 붙는다. lint 오류가 있으면 400과 `issues`를 반환한다. 실행을 시작할 때 현재 문서를 snapshot으로 고정한다. `expected_rev`를 주면 문서 리비전이 다를 때 409를 반환한다. `expected_links`는 화면이 읽은 원본의 판이며 `{보드 ID: {rev, version} | null}`이다. 여러 겹 링크한 보드까지 모두 담는다. 하나라도 다르면 실행을 저장하지 않고 409를 반환한다. HTTP 요청에서 생략하면 대조하지 않는다. MCP의 `run_start`는 이 값을 받지 않았고 `flow_get`으로 읽어 둔 값도 없으면 링크가 있는 보드를 실행하지 않는다.
- `GET /api/flows/:id/runs` → `{runs: Run[]}` (최근 순)
- `GET /api/runs/:rid` → `{run: RunDetail}`. HTTP 응답과 WebSocket의 `RunDetail`에는 임대 토큰을 넣지 않는다. 서버는 임대 획득 응답의 `StepPacket`으로만 토큰을 준다.
- `POST /api/flows/:id/files?name=` (본문은 파일 그대로) → `{file: FileRef}`. 내용의 SHA-256이 ID이고 `files/`에 보관한다. `FileRef.reads`는 모델이 읽을 수 있는 것(text, picture, both, none). 남이 만든 압축·문서는 시간과 메모리 제한이 있는 별도 프로세스(`file-reader.ts`)에서 연다.
- `GET /api/flows/:id/files/:sha[?look=1]` → 원본, 또는 모델이 보는 그림. 손님은 그 보드에 붙은 파일만 받는다. 사진·영상·소리 말고는 내려받기로만 나간다.
- `POST /api/pdf` `{html, width?, height?, margin?}` → PDF. macOS의 WebKit으로 인쇄하며 스크립트와 외부 자원은 막는다.
- 노드의 `files`는 이어진 단계의 `StepPacket.files`로 간다. `control`(pick, scale, file, text)이 있으면 pick과 scale의 `answer`는 서버가 다시 계산한다. `flow.presets`는 보기의 이름으로 값을 저장한다.
- `GET /api/runs/:rid/images/:name` → 그 실행에서 만든 이미지나 클립. 노드의 `makes: {kind: images|cards|video, ratio, engine, style?}`가 있는 단계의 출력은 `{answer, made: CardDeck}`이고, `made.items[].image`가 파일 이름이다. `makes: {kind: table|choices|slides|page|files, style?}`이면 출력은 `{answer, made: Work}`다(`packages/core/src/works.ts`). `each: true`인 에이전트 단계는 앞 단계 결과의 항목마다 따로 묻고 결과를 모은다. 목록이 없으면 단계가 실패한다.
- `POST /api/runs/:rid/next` body `{agent?: AgentName}` → `{packet: StepPacket}` 또는 `{packet:null, status: Run['status'], waiting: [{node_id, status, reason?}]}`. 조건이 맞는 첫 'ready' 단계를 claim한다(lease 기본 900초, 노드 timeout_s 사용). agent 인자가 있으면 그 agent 또는 'manual' 담당 단계만 준다. 인자가 없으면 아무 agent 단계나 준다. 승인 대기 항목에는 `reason: '사람 승인 대기'`를 붙인다. 지정한 포트가 있으면 `StepPacket.ports`에 `inputs`와 `outputs` 배열을 담는다.
- `POST /api/runs/:rid/steps/:node_id/submit` body `{lease_token, submission_id, output?, outcome?, error?}` → `{accepted: boolean, reason?, run}`. lease_token이 현재 임대와 다르면 409. 같은 제출을 재전송할 때만 `submission_id`를 재사용한다. 새 제출에는 임대 토큰과 별개의 무작위 ID를 쓴다. 서버는 제출 ID를 중복 판정용 저장소에만 둔다. 기존 이벤트의 제출 ID도 제거한다. 서버는 제출 오류에서 임대 토큰을 가리고, 토큰이 담긴 출력과 분기 결과는 거절한다. agent 단계는 `validate(output_schema, output)`, decision(규칙 없음) 단계는 outcome이 outcomes 안에 있어야 한다. error가 있으면 실패 시도로 기록하고 retry_max 안이면 다시 ready.
- `POST /api/runs/:rid/approvals/:node_id/decide` (사람 전용) body `{decision:'approved'|'rejected', visit, args_hash, always_allow?: boolean}` → `{run}`. 트랜잭션 안에서 현재 대기 승인과 `visit`, `args_hash`를 대조한다. 하나라도 다르면 409. `always_allow: true`는 `none` 또는 effects를 생략한 명령을 승인할 때 허용한다. 명령을 승인하려면 [본인 확인](#본인-확인)이 필요하다.
- `GET /api/flows/:id/trusted` (사람 전용) → `{trusted: TrustedCommand[]}`. 각 항목에 `flow_id`, `node_id`, `command_hash`, `argv`, `cwd`, `identity`를 반환한다. 과거 형식의 항목에는 `identity`가 없다. 사람은 과거 항목도 조회하고 해제할 수 있다.
- `DELETE /api/flows/:id/trusted/:node_id/:command_hash` (사람 전용) → `{ok: true}`. 이후 실행에는 해당 신뢰를 적용하지 않는다.
- `POST /api/runs/:rid/steps/:node_id/confirm` (사람 전용) body `{result:'done'|'failed', visit, note?}` → needs_check 단계를 사람이 정리한다. 트랜잭션에서 현재 방문과 일치하는지 확인한다. 다르면 409. 이미 취소되거나 실패한 실행은 기존 실행 상태를 유지한다.
- `POST /api/runs/:rid/cancel` (로그인한 화면 또는 주인)
- `POST /api/runs/:rid/auto` (로그인한 화면 또는 주인) body `{agents?: AgentName[]}` → 백그라운드에서 해당 agent 담당 단계를 어댑터(1.4)로 자동 수행 시작. `{started:true}`.
- 단계와 명령의 작업 폴더는 보드에 연결한 Mac 폴더다. 연결이 없으면 서버의 작업 폴더를 쓴다. 폴더가 없으면 단계가 실패하고 이유를 남긴다. 승인과 신뢰에는 작업 폴더가 들어가므로 폴더가 바뀌면 다시 묻는다.
- 실행 상태가 바뀔 때마다 같은 flow 구독자에게 `{type:'run', run: RunDetail}` 방송.

공유와 그 밖의 경로
- `GET|POST|DELETE /api/flows/:id/room`: 공유 상태 읽기, 켜기, 중지. 켜기와 중지는 주인 전용이다. 켤 때마다 [본인 확인](#본인-확인)을 한다. 이미 켜져 있으면 묻지 않는다. 중지하면 그 보드의 초대 키를 모두 취소한다.
- `DELETE /api/sharing` (주인 전용): 공유 중인 보드가 없을 때 서버를 개인 모드로 되돌린다. 있으면 409. 남은 초대 키를 모두 폐기하고 열린 WebSocket을 다시 연결하게 한다.
- `POST /api/flows/:id/room/members`, `DELETE /api/flows/:id/room/members/:member` (주인 전용): 초대 키 발급과 취소. 발급할 때마다 [본인 확인](#본인-확인)을 한다.
- `GET|POST /api/flows/:id/room/chat`, `POST /api/flows/:id/room/ask`: 채팅과 모델 답변 요청.
- `POST /api/node-add`, `POST /api/quick-edit`: 빠른 추가와 수정. 초대 키로 보낼 때 `base_rev`가 없으면 400과 이유를 반환한다.
- `POST /api/flows/:id/plan`, `POST /api/flows/:id/outline`: 구성하기와 구조로 펼치기.
- `GET|POST /api/flows/:id/brainstorm`: AI 탭의 제안.
- `GET|POST /api/connections`, `GET /api/engines`, `GET /api/models`, `GET /api/skills`, `GET|PUT /api/settings`: 연결 점검, 그림 엔진, 모델, 스킬, 설정.
- `GET|POST /api/shelf`, `GET /api/search`, `GET /api/flows/:id/history/:item`: 보드 묶음, 찾기, 항목의 이력.
- `GET /api/flows/:id/submarine`, `POST /api/flows/:id/submarine/start|stop|propose|withdraw|confirm|interrupt`: 서브마린의 상태, 켜고 끄기, 제안과 확정. 한 서버에서 한 창만 켤 수 있다. `AFLOW_SUBMARINE=0`이면 경로가 없다.
- `GET /api/submarine/voice/state`, `POST /api/submarine/voice/start|:id/audio|:id/cancel`: 이 Mac 안의 음성 인식.
- `POST /api/flows/:id/submarine/talk/open|alive|say|close`: 이어지는 대화. 동의한 창이 모델 이름을 함께 보낸다.
- `/api/projects`, `/api/recap` (주인 전용): Mac 폴더 연결, 운영 규칙, 작업 지도.

#### 본인 확인

주인만 쓴다. `packages/server/src/confirm.ts`, `touch.ts`, `webauthn.ts`가 맡는다. 서버의 로그인만으로는 명령을 승인할 수 없다.

- 확인이 필요한 요청은 403과 `confirm`을 반환한다. 승인 기기가 없으면 `{needs: 'device'}`, 있으면 `ConfirmAsk`(`{id, about, until, challenge, ways}`)다. 화면은 기기에서 답을 받은 뒤 같은 요청을 `X-Anthill-Confirm: <id>`와 함께 다시 보낸다.
- 물음은 6분 가고 한 번만 쓴다. 로그인, 무엇을 승인하는지(`about`), 요청의 내용에 묶인다. 하나라도 다르면 새로 묻는다.
- 매번 묻는 일은 명령 승인, 항상 허용, 자동화의 미리 허용, 공유 시작, 초대 키 발급, 승인 기기 더하기와 빼기다. 명령을 거절할 때는 묻지 않는다.
- 손님이 결과를 승인한 자동화 실행에서는 미리 허용한 단계도 주인에게 다시 묻는다. 이 일을 모르는 1.9.0 전의 실행 Mac에서는 손님의 결과 승인을 409로 거절한다. 손님이 승인하면 실행 Mac에 적어 둔 그 실행의 미리 허용도 비운다. 그 뒤 1.9.0 전으로 내려간 Mac도 다시 묻는다.
- 결과 승인과 needs_check 확인은 화면 표로 받는다. 응답 머리글 `X-Anthill-Pass`로 받은 표를 화면이 페이지 메모리에만 두고 뒤의 요청에 보낸다. 12시간 가고 로그아웃하면 끝난다. 승인 기기가 없으면 묻지 않는다.

| 요청 | 본문 | 응답과 조건 |
|---|---|---|
| `GET /api/confirm` | | `{devices, add, open_until?, here?, passkey}`를 반환한다. `add`는 `first`, `known`, `closed` 가운데 하나다. `here`는 이 화면이 열린 Mac이다. |
| `POST /api/confirm/asks/:id/mac`, `.../passkey` | `{device}`, 패스키 서명 | 앞은 고른 Mac에 Touch ID 창을 띄우고 답을 기다린다. 화면이 연결을 끊으면 창을 닫는다. |
| `DELETE /api/confirm/asks/:id` | | 물음을 거둔다. |
| `POST /api/confirm/devices` | `{kind: 'mac'}` 또는 `{kind: 'passkey', name}` | Mac은 창을 띄워 등록을 마친다. 패스키는 `{creation}`을 주고 `POST /api/confirm/devices/finish`에서 마친다. |
| `DELETE /api/confirm/devices/:id` | | 기기를 뺀다. |

- 실패는 `{error, code}`다. `code`는 `busy`, `paused`, `cancelled`, `timeout`, `tools`, `enclave`, `old`, `missing`, `failed` 가운데 하나다.
- 첫 기기는 서버 Mac에서 언제든 등록한다. 서버를 처음 켠 뒤 15분 동안은 전부터 연결된 다른 Mac에서도 된다. 서버 Mac에서 `anthill confirm open`을 실행하면 15분 동안 Mac이나 휴대폰 한 대를 더할 수 있다. 그 밖에는 등록한 기기로 확인한다.
- Mac의 열쇠는 Secure Enclave에 있고 사람이 확인해야 서명한다. 서명하는 글은 `ConfirmText`의 JSON이다. 창의 글은 그 Mac이 서명할 글에서 직접 만든다. 손잡이는 `<데이터>/touch/key.json`에 두고 백업하지 않는다. 다시 등록할 때는 서버가 받아들일 때까지 앞의 열쇠도 남긴다.
- 패스키는 tailnet 주소로 연 화면에서만 만들고 쓴다. 사용자 확인(UV)이 있는 ES256만 받는다.
- 같은 macOS 사용자로 도는 프로그램이 코드나 데이터베이스를 바꾸는 것은 막지 못한다.

#### 대화 그림과 함께 보기

대화 번호는 `codex:`, `claude:`, `grok:`으로 시작한다. MCP와 `anthill watch`가 `X-Anthill-Talk`로 보낸다.

- `GET /api/flows`는 편집자가 아니면 `talks: TalkView[]`도 준다. 보관하지 않은 그림을 대화별로 묶은 목록이다. 30일 동안 열지 않은 묶음은 `folded`가 참이다.
- `POST /api/sketches/:flow/keep` `{project_id?}`: 일반 보드로 바꾼다. 프로젝트에 넣거나 고정하거나 일반 보드가 링크해도 바뀐다. 바꾸기 전에는 실행, 자동화, 공유, 폴더 연결이 409다.
- `DELETE /api/talks/:id?pages=<보드 ID,...>`: 그 대화의 그림 가운데 `pages`에 적은 것만 지운다. `pages`가 없으면 400이다. 보관한 보드는 지우지 않는다.
- `POST /api/follow` `{flow_id}`, `DELETE /api/follow`: 요청한 대화의 함께 보기를 켜고 끈다. 대화 하나는 한 보드만 본다.
- `DELETE /api/flows/:id/followers/:talk`: 화면의 그만 보기.
- `GET|POST /api/offers` `{on}`: 대화가 먼저 그림을 권할지 정한다. 기본은 켜짐이다.

### 1.3 실행기 규칙(서버가 강제)

- 저장하고 반환하는 스냅샷에는 원본 문서를 사용한다. 실행 그래프는 `executableDoc`으로 만든다. 평탄화 전에 `exec=false` 유형과 `note`에 연결된 선을 제외한다. 검사에는 원본 `note` 연결에 대한 경고를 남긴다.
- 유효 포트는 명시한 포트 ID를 우선한다. 생략하면 해당 목록의 첫 포트 또는 기본 포트를 사용한다. 분기·승인 노드에서 나가는 선은 `edge.when`을 우선한다. 선에 조건이 없거나 빈 문자열이면 출발 출력 포트의 `when`을 상속한다. 다른 종류의 출력 포트에 쓴 `when`은 검사에서 경고하고 실행에 적용하지 않는다.
- 중첩 그룹은 안쪽부터 평탄화한다. 같은 입력 포트의 바깥 유입선과 내부 진입선을 모두 조합한다. 출력 포트도 내부 출구선과 같은 포트의 바깥 유출선을 모두 조합한다. 그룹의 안쪽 면에서 입력 포트는 선의 출발점이며 출력 포트는 선의 도착점이다.
- 평탄화한 선의 ID는 `앞선ID~뒤선ID`로 만든다. 앞선의 출발 노드·포트·유효 조건과 뒤선의 도착 노드·포트를 사용한다. 그룹과 그 경계에 닿는 원래 선을 제거한다. 평탄화 뒤 내부 진입점에 선이 두 개 이상 들어오면 기존 합류 설정을 우선한다. 설정이 없으면 그룹의 `join` 또는 `any`를 적용한다. 좌표는 실행에 영향을 주지 않는다.
- 검사는 원본 문서의 소속 그룹·포트·게이트 구조와 평탄화한 실행 경로를 확인한다. 실행선이 그룹 포트의 한쪽에 있으면 맞은편에도 실행선을 연결한다. 설명용 선은 그룹 경계, 포트 ID, 열린 그룹 포트 검사에서 제외한다. 평탄화한 선에 관한 오류는 그 선을 구성한 첫 원본 선에 표시한다.
- 단계는 `(node_id, visit)`으로 식별한다. 단계와 대기 합류에는 실제 도착의 출발 단계와 선을 `from`에 기록한다. 시작 단계의 `from`은 빈 배열이다.
- 노드가 완료되면 나가는 실행선을 따른다. 분기·승인은 결과와 유효 `when`이 같은 선만 따른다. 다른 노드는 나가는 실행선을 모두 따른다.
- 완료된 대상의 새 방문을 여는 되돌림에는 두 조건이 있다. 출발 단계의 `from`을 거슬러 대상의 현재 방문에 닿으면 새 방문을 연다. 자기 루프도 포함한다. 또는 선에 유효 `when`이 있고 정적 실행 그래프에서 대상이 선의 출발 노드에 도달할 수 있으면 새 방문을 연다. 포트에서 상속한 `when`도 적용한다. 출처가 없는 이전 기록은 정적 되돌림 판정으로 처리한다.
- 늦거나 중복된 도착은 `arrival_ignored` 이벤트에 기록한다. payload에 `edge`, `source`, `target`, `reason`(`late` 또는 `duplicate`)과 유효 `when`이 있으면 그 값을 넣는다. 새 방문이 `max_visits`(기본 1)를 넘으면 실행을 실패 처리한다.
- 재방문이 이전 경로를 대체하면 끝나지 않은 인과적 후손을 `superseded`로 닫는다. 그 경로에서 대기 합류에 쌓인 도착도 제거한다. 새 회차가 이미 재개한 갈래는 이어서 실행한다. 대체된 임대로 제출하면 409를 반환하고 `step_superseded_submit`을 기록한다. 실행 중인 명령은 중단을 요청하며 기존 원장과 결과 확인 절차를 따른다.
- `any` 합류의 `from`에는 첫 도착만 기록한다. 같은 방문이 대기 중이거나 실행 중일 때 추가로 도착하면 `arrival_ignored`에 `duplicate`로 남긴다. `all` 합류는 현재 대기에 기록된 출발 노드의 도착만 센다. 도착하지 않은 입력에도 활성 단계나 다른 대기 합류에서 대상 합류를 거치지 않고 도달할 수 있으면 기다린다. 단계가 끝날 때마다 대기 합류를 다시 확인한다. 활성 단계 없이 합류가 계속 대기하면 `join_deadlock`을 기록하고 실행을 실패 처리한다.
- kind별 처리:
  - agent: ready로 두고 에이전트가 next/submit으로 처리.
  - decision: rule이 있으면 서버가 `evalRule`로 즉시 계산(outcome). outcome에 맞는 선이 없으면 실행 failed. rule이 없으면 agent 단계처럼 에이전트가 outcome을 제출.
  - approval: waiting_approval. args = show 경로 값들의 객체 {경로: 값}. args_hash = sha256(JSON.stringify(args)). 사람 결정 시 outcome='approved'|'rejected'.
  - task: `renderTemplate`로 입력값을 치환하고, 실행 파일은 cwd 또는 PATH에서 절대경로로 해석한다. 승인 `args`에 `argv`, `cwd`, `identity`를 기록한다. `identity.cwd_realpath`는 실제 작업 디렉터리다. `identity.executable`은 실행 파일의 `realpath`와 내용 `sha256`이다. `identity.files`는 실행 파일이 인터프리터(sh·bash·zsh·python·node·ruby·perl 등)일 때 첫 번째 비옵션 인자가 cwd 기준 일반 파일이면 그 스크립트의 인덱스, `realpath`, 내용 `sha256`을 담는다. 다른 파일 인자는 명령이 스스로 바꾸는 출력 파일일 수 있어 넣지 않는다. `args_hash`는 전체 args JSON의 SHA-256이다.
  - 실행 직전: 저장된 현재 방문이 여전히 실행 가능한지 확인한다. 대체되거나 실행이 종료된 방문의 외부 작업 예약은 `effect_released`로 해제한다. 현재 파일과 작업 디렉터리의 동일성도 다시 계산한다. 값이 바뀌거나 대상을 읽을 수 없으면 `command_identity_changed`를 기록하고 새 승인을 받는다. 통과한 명령은 확인한 경로와 실제 cwd로 `shell:false`를 사용해 실행한다. 작업 출력은 `{stdout,stderr,code}`다.
  - 신뢰 목록: `effects='none'` 또는 effects를 생략한 명령에만 적용한다. `command_hash=sha256(JSON.stringify([argv,cwd,identity]))`를 쓴다. “이 명령 항상 허용”을 선택하면 `(flow_id, node_id, command_hash)`를 저장한다. 이후 세 값이 모두 같은 명령은 바로 실행한다. 이전 형식의 신뢰 항목과 대기 승인은 새 승인 대상이다.
  - 파일 검사 범위: 직접 전달한 일반 파일까지 검사한다. 셸의 `-c`, Node·Python의 인라인 코드, npm·make의 간접 실행은 다른 파일이나 설정에 의존할 수 있다. 검사 직후나 프로그램이 파일을 여는 동안 로컬에서 파일을 바꿀 수도 있다.
  - 외부 작업: `effects='external'`이면 방문마다 사람 승인을 받는다. 출처가 없는 단계가 섞인 실행에서 재방문하면 미완료 외부 작업의 승인을 무효화하고 `requires_reapproval`로 다시 승인을 요구한다. 실행 직전 effects 원장에 `key=run:node:visit`을 reserved로 기록한다. 프로세스가 시작되지 않으면 예약을 해제한다. 이미 시작한 작업이 실패하거나 재시도로 대체되면 원장은 unknown, 단계는 needs_check로 보낸다.
  - 원장 전이: 새 키는 reserved로만 등록한다. reserved는 done, unknown 또는 released가 될 수 있다. released는 재시도 때 reserved로 되돌아간다. unknown은 사람이 결과를 확인하면 done이 된다. done은 최종 상태이며 기록한 결과를 보존한다.
  - 서버 복구: reserved 외부 작업은 원장을 unknown으로 바꾸고 단계는 needs_check로 보낸다. 이전 서버에 running으로 남은 모든 명령도 needs_check로 보낸다. 완료 또는 실패 판정은 사람이 한다.
  - gate: `or`는 `join='any'`, `and`는 `join='all'`로 실행한다. 합류 조건을 충족하면 즉시 done 처리하고 나가는 모든 선으로 진행한다.
  - end: 도달하면 done. 활성 단계가 모두 끝나고 end가 하나라도 done이면 run completed. 진행할 단계가 없는데 end에 못 갔으면 failed.
- 임대 만료된 claimed agent 단계는 다음 next 호출 때 ready로 되돌린다(attempt 유지).
- inputs 컨텍스트: `{inputs: run.inputs, steps: {<node_id>: {output, outcome}}}` — 같은 노드의 최신 visit 값.
- run_events에 모든 전이를 남긴다(type 예: step_ready, step_claimed, step_submitted, step_rejected, step_done, approval_requested, approval_decided, approval_trusted, command_identity_changed, effect_reserved, effect_released, effect_done, effect_unknown, step_needs_check, run_completed, run_failed).

### 1.4 에이전트 어댑터(push 모드, packages/server/src/adapters)

공통 인터페이스: `runAgent(packet: StepPacket, opts:{cwd, timeoutMs}) => Promise<{output?: unknown, outcome?: string, error?: string, raw: string}>`.
프롬프트: 한국어로 단계 제목·지시문·입력(JSON)·포트 정의(있는 경우)·출력 스키마를 주고 "JSON만 출력"을 요구한다. 결과 스키마는 agent면 output_schema, decision이면 `{outcome: enum}`. `toStrictSchema`로 변환해 임시 파일에 쓴다.

단계 패킷은 노드에 저장한 `model`과 `effort`를 전달한다. 프롬프트는 지정된 스킬의 `SKILL.md`를 먼저 읽도록 안내한다. Codex는 모델 지정 시 `--model`과 OpenCodex 제공자 설정을 넘긴다. OpenCodex가 응답하지 않으면 OpenAI 모델은 제공자 설정 없이 넘기고, 다른 모델은 실행하지 않고 오류를 돌려준다. 설치된 `opencodex-catalog.json`이 있으면 함께 사용한다. 추론 강도는 `model_reasoning_effort`로 넘긴다. Claude Code는 `--model`, `--effort`를 쓴다. Grok은 `--model`, `--reasoning-effort`를 쓴다. OpenCodex 제공자 설정은 `gateway`가 `opencodex`일 때만 넘긴다.
- codex: `codex exec --skip-git-repo-check --sandbox read-only --output-schema <schema.json> -o <out.txt> -C <cwd> -` (프롬프트는 stdin). out.txt를 JSON 파싱.
- claude: `claude -p --output-format json --json-schema <schema 문자열> --disallowedTools <tools_deny 및 Bash,Write,Edit> ` (프롬프트 stdin). 결과 JSON의 structured 출력 필드(`structured_output` 우선, 없으면 `result` 문자열을 JSON 파싱).
- manual: 자동 수행하지 않는다(사람이나 MCP 에이전트가 처리).
- 자식 프로세스의 기본 환경은 `PATH`, `HOME`, `LANG`, `TMPDIR`, `USER`, `SHELL`이다. CLI는 해당 어댑터의 인증·설정 허용 목록을 추가한다. 목록은 `packages/server/src/adapters/index.ts`에 둔다.
- 어댑터 단위 테스트는 실제 CLI를 부르지 않는다(실행 파일 경로를 주입 가능하게 하고 가짜 스크립트로 시험).

플로우 어시스턴트는 빈 임시 작업 디렉터리에서 CLI를 실행한다. Codex는 `read-only` 샌드박스에서 사용자 설정, 셸, 웹 검색, MCP 등을 비활성화한다. Claude Code는 `--tools ''`와 빈 MCP 설정으로 실행한다.

기본 제한은 재요청을 포함해 240초다. 서버가 정상 종료되면 생성 중인 CLI 요청을 취소한다. 강제 종료로 남은 CLI 요청은 재시작 때 오류로 기록한다.

CLI 응답 스키마는 `{reply, summary, questions, ops_json}`이다. `ops_json`은 `Op[]`의 JSON 문자열이다. 서버는 프롬프트에 넣은 문서에서 연산을 검증하고 lint 결과와 `base_rev`를 남긴다. 파싱·적용·검사 오류가 있으면 한 번 다시 요청한다. 재요청이 실패하면 보관한 첫 검토안이나 오류를 기록한다.

적용할 연산이 `base_rev` 이후 같은 필드의 수정이나 대상 삭제와 겹치면 409와 `stale` 제안을 반환한다. 다른 필드의 변경은 보존하고 현재 문서에 제안을 적용한다.

프롬프트는 한국어 지시문, 연산 예시, 현재 문서와 lint, 최근 대화 최대 20개, 이번 답변을 담는다. 문서에서 스타일과 좌표는 빼고 노드 본문, 선 설명, 포트, 그룹, `parent`와 `order`를 남긴다. `draft`는 초안 제안과 필요한 질문을 만든다. `tidy`는 먼저 모호한 점을 묻고 답변으로 정리안을 만든다. `chat`은 질문에 답하거나 요청한 편집을 제안한다.

### 1.5 WebSocket (/ws)

- 클라이언트 첫 메시지 `{type:'hello', flow_id, actor, token?}` → 서버 `{type:'snapshot', doc, threads, assistant}`. `assistant`에는 해당 플로우의 대화가 담긴다. 이후 같은 flow의 방송을 받는다.
- `{type:'ops', ops, client_seq}` → HTTP ops와 동일 처리. 로그인 토큰은 `hello`에서 한 번 확인한다. 성공은 방송(`client_seq` 포함)으로, 실패는 보낸 이에게 `ops_rejected`.
- 링크한 원본이 바뀌거나 지워지면 `{type:'links_changed'}`를 방송한다. 여러 겹 링크한 보드에도 보낸다. 원본의 ID는 넣지 않는다. 편집자의 `GET /api/flows/:id/room` 응답에는 링크 안에 할 일이 있는지만 `linked_work`로 알린다.
- 어시스턴트 메시지가 추가되거나 바뀌면 `{type:'assistant', messages}`로 해당 메시지를 방송한다. 대화를 비우면 빈 배열을 방송한다.
- 더한 Mac이 켜지거나 꺼지거나 맡은 보드가 바뀌면 `{type:'machines_changed'}`를 방송한다.
- 더한 Mac은 `/machine`에 `Authorization: Bearer <키>`로 연결한다. 키를 모르면 401, 접속을 허용하지 않으면 403, 키를 찾다가 잠시 실패하면 503이다. 주고받는 말은 `packages/core/src/machines.ts`의 `FromMachine`과 `ToMachine`이다. 받은 Mac은 서버가 `kept`로 답하기 전에는 첫 단계를 시작하지 않는다.
- 함께 보는 대화는 `{type:'hello', flow_id, actor, observer: true, follow: true, talk, rev?, visit?}`로 시작한다. 서버는 대화가 어느 장을 보는 동안마다 번호를 붙이고 `snapshot`의 `visit`에 싣는다. 다시 연결할 때 마지막으로 본 보드, `rev`, `visit`을 보내면 그 뒤의 편집을 누가 했는지와 함께 `{type:'missed', edits}`로 500건씩 보내고, 이어서 `snapshot`을 보낸다. `snapshot`을 받으면 `{type:'seen', visit}`으로 답하고, 서버는 그보다 앞의 장을 버린다. 보지 못한 장은 마지막 열 장까지만 남긴다. 사람에게 알렸으면 `{type:'told', flow_id}`를 보낸다.
- 화면은 `{type:'followers', followers}`로 함께 보는 대화를 안다. 대화가 다른 장으로 옮기면 그 대화에 `{type:'follow_moved', flow_id}`를, 그만 보면 `{type:'follow_ended'}`를 보낸다. 연결이 끊긴 사이에 옮겼으면 앞의 장을 떠날 때까지의 편집부터 차례로 보낸다. 장마다 `follow_moved`, 옮겨 온 때의 `snapshot`, `missed`, 떠난 때나 지금의 `snapshot`을 보낸다. 끊긴 사이에 그만 보기를 눌렀으면 다시 연결할 때 알린다.
- `ops` 방송의 `from`은 `screen`, `guest`, `program` 가운데 하나다. `talk`은 고친 대화다. 편집자에게는 둘 다 주지 않는다. 받는 쪽은 `packages/core/src/flowChange.ts`로 뜻이 바뀐 편집만 가린다.
- `{type:'presence', cursor, selection}` → 다른 구독자에게 `{type:'presence', actor, color, cursor, selection}` 방송. 연결이 끊기면 `left`.

## 2. 웹 편집기 (packages/web)

- Vite + React 19 + @xyflow/react 13 + @dagrejs/dagre. 개발 서버 프록시는 /api와 /ws를 http://127.0.0.1:4848로 전달한다. 앱 서버에 `AFLOW_DEV_ORIGIN=http://localhost:5173`을 설정하고 같은 주소로 Vite를 연다. `npm run build`로 dist 생성.
- 화면 문구는 앱 언어를 따른다. 한국어 원문이 코드에 있고 번역은 `packages/core/src/locales/`에 둔다. 사용자는 개발자가 아니다.
- 레이아웃: 왼쪽 플로우 목록(새 플로우 버튼), 가운데 캔버스, 오른쪽 탭 패널(속성 | 주석 | 실행). 상단 바: 플로우 제목(편집 가능), 검사 결과 배지(오류 n·경고 n, 클릭하면 목록과 해당 노드 강조), 자동 배치 버튼, 방향 LR/TB, 접속 중 사람·에이전트 표시.
- 캔버스
  - 노드 색과 도형은 테마 및 개별 스타일을 따른다. 에이전트 노드에는 담당을 표시한다. 외부 작업에는 경고를 표시한다.
  - 선 이름 표시. when이 있으면 이름 옆에 조건 표시. 승인 단계에서 나가는 선은 `approved`를 "승인하면", `rejected`를 "거절하면"으로 보인다. 선을 더블클릭하거나 고른 뒤 F2를 누르면 그 자리에서 이름(`label`)과 의미(`description`)를 고친다.
  - 키보드(캔버스 포커스, 노드 선택 상태): Tab=자식 노드 추가(선택 노드에서 나가는 선 + parent 설정, 바로 제목 편집), Enter=형제 추가(같은 parent, 그 parent에서 선), Delete/Backspace=삭제, F2 또는 더블클릭=제목 편집, Cmd+L=자동 배치. 빈 캔버스에서 Enter=루트 노드 추가.
  - 노드를 드래그로 연결하면 edge.add. 드래그 이동은 node.update{x,y,pinned:true}로 보낸다(드래그 끝날 때 한 번).
  - 자동 배치: dagre로 parent 트리를 기본 선으로 쓰고 나머지 선도 그래프에 넣어 배치. pinned가 아닌 노드만 좌표 갱신(node.update 묶음 1번).
  - 주석이 있는 노드·선에 말풍선 배지(열린 스레드 수).
  - 실행 중인 run을 선택하면 단계 상태로 노드 테두리 색 표시(ready 파랑, claimed 보라 점멸, waiting_approval 주황, done 초록, failed 빨강, needs_check 빨강 굵게).
  - 다른 접속자 커서와 선택을 이름표와 색으로 표시.
  - 주석 제안 미리보기: 스레드의 proposal을 선택하면 `applyOps` 결과를 반투명 겹침으로 보여 준다(추가 초록, 삭제 빨강 점선, 변경 노랑).
- 속성 탭: 선택 노드의 종류·제목·지시문·담당 에이전트·출력 스키마(JSON 텍스트, 검증)·허용/금지 도구·재시도·제한 시간·명령(argv 한 줄에 하나)·외부 작업 여부·분기 규칙·결과값·합류 방식·방문 상한·승인 표시 항목. 선 선택 시 이름·조건·의미. 변경은 node.update/edge.update로 즉시 전송(입력 디바운스 400ms).
- 주석 탭: 선택 대상의 스레드 목록·새 스레드(담당: '@agent' 기본)·답글·상태 배지. proposed면 요약, 검사 결과, 연산 목록(체크박스), [미리보기] [선택 적용] [거절]. 로그인한 화면에서 적용·거절·해결한다.
- 실행 탭: 입력값(JSON) + [실행 시작], 실행 목록, 선택 실행의 단계 표(노드, 방문, 상태, 담당, 출력 요약), 승인 대기 카드([승인] [거절], 명령은 argv와 실제 cwd, 파일 경로·해시, 검사 범위 표시), `none` 명령의 [이 명령 항상 허용] 체크박스, 사람 전용 신뢰 목록과 [허용 해제], 실행 상태와 관계없이 needs_check에 확인 카드(방문 번호와 [완료로 처리] [실패로 처리]), [자동 수행: codex/claude 선택] 버튼, 이벤트 로그.
- 상태는 WebSocket으로 받는다. 연산은 낙관적으로 로컬 적용 후 서버 방송으로 확정(서버 rev 기준으로 snapshot 재동기화 가능하면 충분). 연결이 끊기면 재접속하고 snapshot을 다시 받는다.
- 개인 보드는 서버가 반환한 `viewer.desktop`으로 편집 가능 여부를 확인한다. 주인만 하는 일은 `viewer.account.owner`로 가린다.
- actor 이름: localStorage('aflow.actor'), 기본 "나".

## 3. MCP 서버 (packages/mcp, 오케스트레이터 작성)

stdio MCP는 로그인 토큰 없이 HTTP API를 호출한다. `list_themes`는 테마 ID, 이름, 분류, 다크 여부를 반환한다. actor는 환경 변수 `AFLOW_ACTOR`(예: codex)로 설정한다. `run_start`와 `run_submit_step`은 승인 대기를 `wait_reason`으로 표시한다. `run_next_step`과 `run_status`는 승인 대기 항목의 `reason`에 “사람 승인 대기”를 표시한다. 에이전트는 대기하거나 사용자에게 알린다. 승인 결정과 신뢰 목록 관리는 사람 전용 HTTP API에서 수행한다.

`flow_focus(flow_id?)`는 브라우저에서 열린 플로우와 선택 대상을 반환한다. `flow_get`은 문서의 리비전과 노드의 `model`, `effort`, `skills`를 포함한다. 바로 편집하려면 `flow_edit(flow_id, ops, base_rev?)`를 호출한다. `flow_apply_ops`도 같은 동작을 한다. 검토할 수정안은 열린 주석에 `thread_propose`로 제출한다.

도구는 24개다. `board_sync`에 `follow: true`를 넣으면 함께 보기를 켜고, 대화가 돌릴 명령(`follow.run`)을 준다. `flow_create`의 `sketch`와 `summary`는 대화 그림을 만든다. `flow_list`는 대화 그림에 `sketch: {talk, mine}`을 붙인다. 대화 번호는 프로그램이 주는 환경 변수와 요청 정보에서 읽고, 찾지 못하면 만들지 않는다.

Claude Code와 Grok은 `anthill watch`의 출력을 읽고 이야기를 시작한다. Codex는 MCP가 `codex queue`로 알린다. 알림에는 보드 ID와 리비전, 바뀐 항목의 ID만 담는다. 마지막 편집에서 5초 뒤에 모아 알리고, 편집이 이어지면 1분에 한 번 알린다. 되돌린 편집, 위치·크기·색·접기만 바꾼 편집, 프로그램이 한 편집은 알리지 않는다. 공유를 켠 서버에서는 쓰지 않는다.

`assistant_pending(flow_id?)`로 수동 요청을 즉시 조회한다. 듣기 모드는 `assistant_wait(flow_id?, timeout_s?)`를 반복 호출한다. 기본 대기는 45초이며 최대 600초다. `assistant_reply(flow_id, message_id, body, questions?, ops?, summary?, base_rev?)`로 웹 채팅에 답한다. 제안을 제출할 때 읽은 문서의 `doc.flow.rev`를 `base_rev`로 보낸다. `assistant_read(flow_id)`로 대화와 진행 상태를 읽는다.

### 3.1 anthill 명령 (packages/cli)

`bin/anthill`이 실행한다. `setup`은 Codex, Claude Code, Grok Build에 MCP와 스킬을 등록한다(`--host`, `--dry-run`, `--remove`). `doctor`는 읽기만 한다. `open [보드 ID]`는 화면을 연다. `confirm open`은 서버 Mac에서 승인 기기 등록을 15분 동안 연다. `watch`는 함께 보기의 변화를 한 줄씩 낸다. 등록을 읽고 쓰는 코드는 서버와 함께 `packages/server/src/hosts.ts`를 쓴다.

## 4. 완료 판정

- `npm test`(core·server·web·mcp·cli) 통과, `npm run typecheck` 통과, `npm run build` 통과.
- 임시 포트 서버와 stdio MCP E2E: 예제 플로우를 실행해 next/submit → decision 자동 → approval 대기 → 사람 승인 → task(echo) 실행 → completed. 거절 경로는 register를 실행하지 않고 completed.
