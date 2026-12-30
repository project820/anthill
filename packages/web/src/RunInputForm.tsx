/** @jsxRuntime automatic */
import { ui } from './i18n.ts';
import { useMemo, useState, type FormEvent } from 'react';
import type { FlowDoc, Run } from '@aflow/core';
import type { Api } from './api.ts';
import { json, parseObject } from './field-values.ts';
import { runDateTime, RunMessage, runErrorText, blockedInput, inferRunInputs, readRunInput, setRunInput, type RunInputHint, type RunInputs } from './RunInputValues.ts';

type InputDraft = {
  values: RunInputs;
  raw?: string;
  extra?: { name: string; value: string };
};

// The inspector unmounts when a validation issue sends the user to another tab.
const drafts = new WeakMap<Api, Map<string, InputDraft>>();
const place = (flow: string) => 'anthill.run-input.' + flow;
/** What was filled in outlives the page being loaded anew for the owner's key, in this tab only. */
function keptDraft(flow: string): InputDraft {
  try {
    const kept = JSON.parse(sessionStorage.getItem(place(flow)) ?? 'null');
    if (kept && typeof kept === 'object' && kept.values && typeof kept.values === 'object' && !Array.isArray(kept.values)) return kept;
  } catch { /* Nothing readable is nothing kept. */ }
  return { values: {} };
}

type Props = {
  api: Api;
  doc: FlowDoc;
  previous?: Run;
  blocked: boolean;
  busy: boolean;
  onStart: (inputs: RunInputs) => void;
};

function InputField({ hint, values, change }: {
  hint: RunInputHint; values: RunInputs; change: (value: string | boolean | undefined) => void;
}) {
  const value = readRunInput(values, hint.path);
  const key = hint.path.join('.');
  const text = typeof value === 'string' || (value === undefined && hint.type === 'text');
  const boolean = typeof value === 'boolean' || (value === undefined && hint.type === 'boolean');
  const label = hint.path.length === 1 && key === 'person' ? ui('대상 인물') : key || ui('(빈 항목 이름)');

  return <div className="field">
    {text ? <label className="field"><span>{label}</span><textarea rows={1} value={typeof value === 'string' ? value : ''}
      placeholder={ui("값을 입력하세요")} onChange={(event) => change(event.target.value)} /></label>
      : boolean ? <label className="field"><span>{label}</span><select value={value === undefined ? '' : String(value)}
        onChange={(event) => change(event.target.value === '' ? undefined : event.target.value === 'true')}>
        <option value="">{ui("미입력")}</option><option value="true">{ui("참")}</option><option value="false">{ui("거짓")}</option>
      </select></label>
      : <><span>{label}</span><small className="muted">{ui("이 값은 고급 JSON에서 편집할 수 있습니다.")}</small></>}
    {value !== undefined && value !== blockedInput && !boolean && <div className="button-row">
      <button type="button" className="link-button" onClick={() => change(undefined)} aria-label={ui('{0} 값 지우기', label)}>{ui("값 지우기")}</button>
    </div>}
  </div>;
}

export function RunInputForm({ api, doc, previous, blocked, busy, onStart }: Props) {
  const flowId = doc.flow.id;
  const [draft, setDraft] = useState<InputDraft>(() => drafts.get(api)?.get(flowId) ?? keptDraft(flowId));
  const [error, setError] = useState<string | RunMessage>('');
  const [notice, setNotice] = useState('');
  const [replacement, setReplacement] = useState<Run>();
  const hints = useMemo(() => inferRunInputs(doc), [doc]);
  const { values, raw, extra } = draft;
  const hasRaw = raw !== undefined;
  const fields = [...hints, ...Object.keys(values)
    .filter((name) => !hints.some(({ path }) => path.length === 1 && path[0] === name))
    .map((name): RunInputHint => ({ path: [name], type: 'text' }))];

  function save(next: InputDraft) {
    let flows = drafts.get(api);
    if (!flows) { flows = new Map(); drafts.set(api, flows); }
    flows.set(flowId, next);
    try { sessionStorage.setItem(place(flowId), JSON.stringify(next)); } catch { /* Kept until the page closes. */ }
    setDraft(next);
    setError('');
    setNotice('');
    setReplacement(undefined);
  }

  function checkExtra() {
    if (extra) throw new RunMessage('새 입력 항목을 추가하거나 취소한 뒤 계속해 주세요.');
  }

  function inputError(error: unknown) {
    if (error instanceof RunMessage) return error;
    const source = (error as Error).message;
    return source === 'JSON 형식을 확인해 주세요.' || source === '중괄호로 감싼 JSON 객체를 입력해 주세요.'
      ? new RunMessage(source)
      : source;
  }

  function editMode() {
    try {
      checkExtra();
      save(raw === undefined ? { values, raw: json(values) } : { values: parseObject(raw) });
    } catch (error) { setError(inputError(error)); }
  }

  function addExtra() {
    if (!extra) return;
    const { name, value } = extra;
    if (!name.trim()) { setError(new RunMessage('항목 이름을 입력해 주세요.')); return; }
    if (Object.hasOwn(values, name) || hints.some(({ path }) => path[0] === name)) {
      setError(new RunMessage('이미 있는 항목입니다. 해당 입력란에서 값을 바꿔 주세요.'));
      return;
    }
    save({ values: { ...values, [name]: value } });
  }

  function loadPrevious(run: Run) {
    save({ values: run.inputs });
    setNotice('이전 입력을 불러왔습니다. 값을 확인한 뒤 실행할 수 있습니다.');
  }

  function start(event: FormEvent) {
    event.preventDefault();
    if (busy || blocked || replacement) return;
    try {
      checkExtra();
      const inputs = raw === undefined ? values : parseObject(raw);
      setError('');
      onStart(inputs);
    } catch (error) { setError(inputError(error)); }
  }

  return <form className="field-group" onSubmit={start}>
    {(hasRaw || extra || fields.length > 0) && <h3>{ui("실행 입력")}</h3>}
    {hasRaw ? <label className="field"><span>{ui("실행 입력값 (JSON 객체)")}</span><textarea className="mono" rows={6} value={raw} spellCheck={false}
      onChange={(event) => save({ values, raw: event.target.value })} /></label> : <>
      {fields.map((hint) => <InputField key={JSON.stringify(hint.path)} hint={hint} values={values}
        change={(value) => save({ ...draft, values: setRunInput(values, hint.path, value) })} />)}
      {extra && <>
        <div className="field-row">
          <label className="field"><span>{ui("항목 이름")}</span><input autoFocus value={extra.name} placeholder={ui("예: 회사")}
            onChange={(event) => save({ values, extra: { ...extra, name: event.target.value } })} /></label>
          <label className="field"><span>{ui("값")}</span><textarea rows={1} value={extra.value}
            onChange={(event) => save({ values, extra: { ...extra, value: event.target.value } })} /></label>
        </div>
        <div className="button-row">
          <button type="button" onClick={addExtra}>{ui("추가")}</button>
          <button type="button" onClick={() => save({ values })}>{ui("취소")}</button>
        </div>
      </>}
    </>}
    <button className="primary" type="submit" disabled={busy || blocked || !!replacement}>{ui("실행 시작")}</button>
    <div className="button-row">
      {!hasRaw && !extra && <button type="button" className="link-button" onClick={() => save({ values, extra: { name: '', value: '' } })}>{ui("시작 값 추가")}</button>}
      <button type="button" className="link-button" onClick={editMode}>{hasRaw ? ui('일반 입력으로 돌아가기') : ui('고급 설정')}</button>
      {previous && <button type="button" className="link-button" disabled={busy} onClick={() => {
        if (Object.keys(values).length || (raw !== undefined && raw !== json(values)) || extra) setReplacement(previous);
        else loadPrevious(previous);
      }}>{ui("이전 입력 불러오기")}</button>}
    </div>
    {replacement && <div className="field">
      <p>{ui('{0} 실행의 입력으로 교체하시겠습니까?', runDateTime(replacement.created_at))}</p>
      <div className="button-row">
        <button type="button" onClick={() => loadPrevious(replacement)}>{ui("입력 교체")}</button>
        <button type="button" onClick={() => setReplacement(undefined)}>{ui("취소")}</button>
      </div>
    </div>}
    {error && <p className="field-error" role="alert">{runErrorText(error)}</p>}
    {notice && <p className="positive-text" role="status">{ui(notice)}</p>}
  </form>;
}
