import { ui } from './i18n.ts';
import {
  NODE_SHAPES, isWork, resolveEdgeStyle, resolveNodeStyle, skinOf,
  type FlowDoc, type FlowEdge, type FlowNode, type GateKind, type NodeShape, type NodeStyle, type Op, type Port, type Skin, type Theme,
} from '@aflow/core';
import { Fragment, useId, useRef, useState, type DragEvent, type ReactNode } from 'react';
import { baseSize, canvasNumber, edgePort, isNamed, numberedPort, portCaption } from './diagram.ts';
import { unwrap } from './groupEdit.ts';
import { useCanvasTheme } from './canvasTheme.ts';
import { linkNote } from './CanvasElements.tsx';
import { endpointPortList, implicitPort, json, parseLines, parseSchema } from './field-values.ts';
import { canAddPort, changePort, type PortChange } from './portCommands.ts';
import { setWork, workNames, workOf, type Work } from './work.ts';
import { WorkFields } from './WorkFields.tsx';
import { skinLook } from './Skin.tsx';
import { CompiledText } from './Pieces.tsx';
import type { Api } from './api.ts';
import { Icon } from './icons.tsx';
import { ideaText, updateIdeaText } from './ideaTools.ts';
import { SkillPicker } from './harness.tsx';
import { useMachines } from './machines.tsx';
import { approvalResults, approvalWhenOptions, itemTitle, kindLabels, whenText } from './labels.ts';
import { gatePath, shapeDetail, shapePath } from './shapes.ts';
import { Choices, ColorField, ConflictEditableField, EdgeStyleFields, EditableField, InspectorSection, Stepper, StylePanel, SwatchSection, skinLabel } from './StylePanel.tsx';
import './inspector.css';

export { ConflictEditableField, EditableField };

function SelectField({ label, value, save, options, pendingLabel }: {
  label: string; value: string; save: (next: string) => void; options: [string, string][]; pendingLabel?: string;
}) {
  return <label className="field">
    <span>{label}</span>
    <select value={value} onChange={(event) => save(event.target.value)}>
      {pendingLabel && <option value="" disabled>{pendingLabel}</option>}
      {options.map(([key, text]) => <option value={key} key={key}>{text}</option>)}
    </select>
  </label>;
}

function NumberField({ label, value, fallback, min, save }: {
  label: string; value?: number; fallback: number; min: number; save: (next: number) => void;
}) {
  return <EditableField label={label} value={value?.toString() ?? ''} placeholder={String(fallback)} type="number" min={min}
    save={(next) => save(next === '' ? fallback : Number(next))} validate={(next) => {
      if (next !== '' && (!Number.isSafeInteger(Number(next)) || Number(next) < min)) {
        throw new Error(ui('{0} 이상의 정수를 입력해 주세요.', canvasNumber(min)));
      }
    }} />;
}

/** What few steps need. The task itself, the model and the results are asked for above. */
function ExecutionFields({ node, update, flow, api }: { node: FlowNode; update: (set: Partial<FlowNode>) => void; flow:string; api?:Api }) {
  const {reply}=useMachines();
  const asks = node.kind === 'agent' || node.kind === 'decision';
  if (!asks && node.kind !== 'task' && node.kind !== 'approval') return null;
  const schemaText = node.output_schema && Object.keys(node.output_schema).length ? json(node.output_schema) : '';
  return <InspectorSection title={ui('세부 설정')} defaultOpen={false}>
      {asks && !(node.kind === 'decision' && node.rule) && <SkillPicker api={api} machine={reply?.boards[flow]} value={node.skills ?? []} save={(skills) => update({ skills })} />}
      {node.kind === 'agent' && <>
        <EditableField label={ui('허용 도구')} value={node.tools_allow?.join('\n') ?? ''} rows={2} hint={ui('한 줄에 도구 하나를 적어 주세요.')}
          save={(value) => update({ tools_allow: parseLines(value) })} />
        <EditableField label={ui('금지 도구')} value={node.tools_deny?.join('\n') ?? ''} rows={2} hint={ui('한 줄에 도구 하나를 적어 주세요.')}
          save={(value) => update({ tools_deny: parseLines(value) })} />
        <EditableField label={ui('출력 스키마')} value={schemaText} rows={4} mono placeholder="{}"
          hint={ui('결과 형식을 JSON으로 작성해 주세요.')}
          validate={parseSchema} save={(value) => update({ output_schema: parseSchema(value) })} />
      </>}
      {node.kind === 'task' && <label className="check-row"><input type="checkbox" checked={node.effects === 'external'}
          onChange={(event) => update({ effects: event.target.checked ? 'external' : 'none' })} />
          {ui('외부 작업 (사람 승인 후 실행)')}</label>}
      {(node.kind === 'task' || node.kind === 'agent') && <div className="field-row">
        <NumberField label={ui('최대 시도 횟수')} value={node.retry_max} fallback={1} min={1} save={(retry_max) => update({ retry_max })} />
        <NumberField label={ui('제한 시간(초)')} value={node.timeout_s} fallback={900} min={1} save={(timeout_s) => update({ timeout_s })} />
      </div>}
      {node.kind === 'decision' && <EditableField label={ui('분기 규칙')} value={node.rule ?? ''} save={(rule) => update({ rule })}
          mono placeholder="inputs.result" hint={ui('규칙을 비워 두면 담당 에이전트가 결과를 선택합니다.')} />}
      {node.kind === 'approval' && <EditableField label={ui('승인 화면 표시 항목')} value={node.show?.join('\n') ?? ''} rows={3} mono
        hint={ui('한 줄에 값 경로 하나를 적어 주세요.')} save={(value) => update({ show: parseLines(value) })} />}
  </InspectorSection>;
}

const alignment = [
  { value: 'left', label: '왼쪽', content: <Icon name="alignLeft" /> },
  { value: 'center', label: '가운데', content: <Icon name="alignCenter" /> },
  { value: 'right', label: '오른쪽', content: <Icon name="alignRight" /> },
] as const;

const fontToggles = [
  ['bold', '굵게'], ['italic', '기울임'], ['underline', '밑줄'], ['strike', '취소선'],
] as const;

const shapeLabels: Record<NodeShape, string> = {
  rect: '사각형', rounded: '둥근 사각형', pill: '캡슐', circle: '원', diamond: '마름모',
  hexagon: '육각형', parallelogram: '평행사변형', document: '문서', cylinder: '원통',
  memo: '쪽지', bubble: '말풍선',
};

function NodeStyleFields({ node, theme, layout, skin, update }: {
  /** A skin draws the shape, the edge and the letters by itself. A color and a width stay with the node. */
  skin?: Skin;
  node: FlowNode; theme: Theme; layout: FlowDoc['flow']['layout']; update: (set: Partial<FlowNode>) => void;
}) {
  const resolved = resolveNodeStyle(node, theme);
  const autoWidth = resolved.width === 'auto';
  const hasBorder = resolved.border !== 'none';
  const borderColor = hasBorder ? resolved.border : theme.ink;
  const save = (set: NodeStyle) => update({ style: { ...node.style, ...set } });
  const fill = skin ? skinLook(resolved, node, skin, theme.dark).fill : resolved.fill;
  function reset(key: keyof NodeStyle) {
    const style = { ...node.style };
    delete style[key];
    update({ style });
  }
  function drawShape(shape: NodeShape) {
    const width = shape === 'circle' || shape === 'diamond' ? 24 : 36;
    const detail = shapeDetail(shape, width, 24, 2);
    return <svg width={width} height="24" viewBox={`0 0 ${width} 24`} aria-hidden="true" focusable="false">
      <path d={shapePath(shape, width, 24, 2)} fill={resolved.fill} stroke={resolved.border}
        strokeWidth={Math.min(2, resolved.border_width)} />
      {detail && <path d={detail} fill="none" stroke={resolved.text} />}
    </svg>;
  }

  return <>
    <InspectorSection title={ui('모양')}>
      <ColorField label={ui('채움색')} palette={theme.palette} value={node.style?.fill} resolved={fill}
        save={(fill) => save({ fill })} reset={() => reset('fill')} />
      {(!skin || node.kind === 'gate') && <div className="inspect-control">
        <div className="inspect-label-row">
          <span className="inspect-label">{node.kind === 'gate' ? ui('논리 게이트') : ui('도형')}</span>
          {node.kind !== 'gate' && <button type="button" className="inspect-reset" aria-label={ui('도형 테마 기본')}
            aria-pressed={node.style?.shape === undefined} onClick={() => reset('shape')}>{ui('테마 기본')}</button>}
        </div>
        {node.kind === 'gate'
          ? <>
            <Choices label={ui('게이트 방식')} value={node.gate ?? 'or'} save={(gate) => update({ gate })}
              options={([['or', ui('하나라도')], ['and', ui('모두')]] as [GateKind, string][]).map(([value, label]) => ({
                value, label, content: <>
                  <svg width="28" height="20" viewBox="0 0 28 20" aria-hidden="true" focusable="false">
                    <path d={gatePath(value, 28, 20)} fill={fill} stroke={skin ? 'currentColor' : resolved.border}
                      strokeWidth={Math.min(2, resolved.border_width)} />
                  </svg>
                  {label}
                </>,
              }))} />
            <p className="inspect-hint">{node.gate === 'and'
              ? ui('활성 경로가 모두 도착하면 통과합니다.') : ui('경로가 하나라도 도착하면 통과합니다.')}</p>
          </>
          : <div className="inspect-shapes" role="group" aria-label={ui('도형')}>
            {NODE_SHAPES.map((shape) => <button type="button" key={shape} aria-label={ui(shapeLabels[shape])} title={ui(shapeLabels[shape])}
              aria-pressed={shape === resolved.shape} onClick={() => save({ shape })}>{drawShape(shape)}</button>)}
          </div>}
      </div>}
      {!skin && <>
      <div className="inspect-control-row">
        <label className="check-row"><input type="checkbox" checked={hasBorder}
          onChange={(event) => save({ border: event.target.checked ? (theme.border === 'none' ? theme.ink : theme.border) : 'none' })} />
          {ui('테두리 사용')}</label>
        {node.style?.border !== undefined && <button type="button" className="inspect-reset" aria-label={ui('테두리 테마 기본')}
          onClick={() => reset('border')}>{ui('테마 기본')}</button>}
      </div>
      {hasBorder && <>
        <ColorField label={ui('테두리색')} palette={theme.palette} resolved={borderColor} save={(border) => save({ border })} />
        <div className="inspect-control-row">
          <span className="inspect-label">{ui('테두리 굵기')}</span>
          <Stepper label={ui('테두리 굵기')} value={resolved.border_width} min={0} max={6} save={(border_width) => save({ border_width })} />
        </div>
      </>}
      <div className="inspect-control">
        <span className="inspect-label">{ui('그림자')}</span>
        <Choices label={ui('그림자')} value={resolved.shadow}
          options={[{ value: 'none', label: ui('없음') }, { value: 'float', label: ui('떠 있음') }, { value: 'lift', label: ui('높이 떠 있음') }]}
          save={(shadow) => save({ shadow })} />
      </div>
      </>}
      <div className="inspect-control">
        <span className="inspect-label">{ui('폭')}</span>
        <Choices label={ui('폭 설정')} value={autoWidth ? 'auto' : 'fixed'}
          options={[{ value: 'auto', label: ui('자동') }, { value: 'fixed', label: ui('고정') }]}
          save={(mode) => {
            if (mode === 'auto') reset('width');
            else if (autoWidth) save({ width: Math.min(640, baseSize(node, layout).width) });
          }} />
        {typeof resolved.width === 'number' && <div className="inspect-control-row">
          <span className="inspect-label">{ui('고정 폭(px)')}</span>
          <Stepper label={ui('고정 폭')} value={resolved.width} min={64} max={640} save={(width) => save({ width })} />
        </div>}
      </div>
      {skin && <p className="inspect-hint">{ui('도형과 테두리, 글자 모양은 노드 테마 ‘{0}’을 따릅니다. 하나씩 바꾸려면 보드 전체에서 ‘{1}’을 고르세요.', skinLabel(skin.id), skinLabel('classic'))}</p>}
    </InspectorSection>
    {!skin && <InspectorSection title={ui('글자')}>
      <div className="inspect-font-row">
        <div className="inspect-segments" role="group" aria-label={ui('글자 서식')}>
          {fontToggles.map(([flag, label]) => <button type="button" key={flag} title={ui(label)} aria-label={ui(label)}
            aria-pressed={resolved[flag]} onClick={() => save({ [flag]: !resolved[flag] })}><Icon name={flag} /></button>)}
        </div>
        <Stepper label={ui('글자 크기')} min={10} max={32} value={resolved.font_size} save={(font_size) => save({ font_size })} />
      </div>
      <div className="inspect-control-row">
        <span className="inspect-label">{ui('정렬')}</span>
        <Choices label={ui('글자 정렬')} value={resolved.align} options={alignment.map(option=>({...option,label:ui(option.label)}))} save={(align) => save({ align })} />
      </div>
      <ColorField label={ui('글자색')} palette={theme.palette} value={node.style?.text} resolved={resolved.text}
        save={(text) => save({ text })} reset={() => reset('text')} resetLabel={ui('자동(대비)')} />
    </InspectorSection>}
  </>;
}

const valueKinds: [string, string][] = [['', '정하지 않음'], ['string', '글'], ['number', '숫자'], ['boolean', '예 / 아니요'], ['array', '목록'], ['object', '여러 값 묶음']];

function PortRow({ port, label, direction, results, outcomeLabels, kind, dragOver, startDrag, endDrag, allowDrop, drop, move, update, remove, guest }: {
  port: Port; label: string; direction: 'inputs' | 'outputs'; results: readonly string[]; outcomeLabels: ReadonlyMap<string,string>; kind: FlowNode['kind'];
  guest?: boolean; dragOver: boolean; startDrag: (event: DragEvent<HTMLButtonElement>) => void; endDrag: () => void;
  allowDrop: (event: DragEvent<HTMLDivElement>) => void; drop: (event: DragEvent<HTMLDivElement>) => void;
  move: (direction: number) => void; update: (port: Port) => void; remove: () => void;
}) {
  const [open, setOpen] = useState(false);
  const detailId = useId();
  const choices = [...new Set([...results, ...(port.when ? [port.when] : [])])];
  const type = typeof port.schema?.type === 'string' ? port.schema.type : '', plain = !port.schema || Object.keys(port.schema).every((key) => key === 'type');
  const types = valueKinds.map(([key, text]): [string,string] => [key,ui(text)]);
  if(!types.some(([key])=>key===type))types.push([type,type]);
  function saveWhen(when: string) {
    const next = { ...port };
    if (when !== port.when) delete next.outcomeLabel;
    if (when) next.when = when;
    else delete next.when;
    return update(next);
  }

  const gone = direction === 'outputs' && port.when && (kind === 'decision' || kind === 'approval') ? ui('이 결과로 나가던 선도 지웁니다.') : ui('이어진 선은 옆 연결점으로 옮깁니다.');
  return <div className="inspect-port" data-drop={dragOver || undefined} onDragOver={allowDrop} onDrop={drop}>
    <div className="inspect-port-row">
      <button type="button" className="icon-button inspect-grip" draggable onDragStart={startDrag} onDragEnd={endDrag}
        aria-label={ui('{0} 순서 바꾸기', label)} title={ui('끌거나 위·아래 방향키로 이동')}
        onKeyDown={(event) => {
          if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
          event.preventDefault();
          move(event.key === 'ArrowUp' ? -1 : 1);
        }}><Icon name="grip" /></button>
      <EditableField bare label={ui('{0} 이름', label)} placeholder={label} value={isNamed(port)||port.labelLiteral ? port.label : ''} save={(label) => update({ ...port, label })} />
      <EditableField bare label={ui('{0} 정의', label)} value={port.description ?? ''} placeholder={direction === 'inputs' ? ui('무엇을 받나요?') : ui('무엇을 내보내나요?')}
        save={(description) => update({ ...port, description })} />
      {guest ? <button type="button" className="icon-button inspect-remove" aria-label={ui('{0} 삭제', label)} title={gone} onClick={remove}><Icon name="trash" /></button>
        : <button type="button" className="icon-button" aria-label={ui('{0} 상세 설정', label)} aria-expanded={open} aria-controls={detailId}
          onClick={() => setOpen(!open)}><Icon name={open ? 'chevronDown' : 'chevronRight'} /></button>}
    </div>
    {open && <div className="inspect-port-detail" id={detailId}>
      <SelectField label={ui('값 종류')} value={type} options={types}
        save={(next) => update({ ...port, schema: { ...port.schema, type: (next || undefined) as never } })} />
      {!plain && <EditableField label={ui('값 형식(JSON)')} value={json(port.schema)} rows={3} mono validate={parseSchema}
        save={(value) => update({ ...port, schema: parseSchema(value) })} />}
      {direction === 'inputs'
        ? <label className="check-row"><input type="checkbox" checked={Boolean(port.required)}
          onChange={(event) => update({ ...port, required: event.target.checked })} />{ui('필수 입력')}</label>
        : results.length > 0
          ? <SelectField label={ui('조건값')} value={port.when ?? ''} save={saveWhen}
            options={[['', ui('없음')], ...choices.map((value): [string, string] => [value, outcomeLabels.get(value) ?? whenText(value, kind)])]} />
          : <EditableField label={ui('조건값')} value={port.when ?? ''} save={saveWhen} />}
      <button type="button" className="inspect-action inspect-remove" aria-label={ui('{0} 삭제', label)} title={gone} onClick={remove}><Icon name="trash" />{direction === 'inputs' ? ui('입력 지우기') : ui('출력 지우기')}</button>
    </div>}
  </div>;
}

function PortSection({ doc, node, direction, edit, guest }: {
  guest?: boolean; doc: FlowDoc; node: FlowNode; direction: 'inputs' | 'outputs'; edit: (ops: Op[]) => boolean;
}) {
  const dragId = useRef<string | null>(null);
  const [dragOver, setDragOver] = useState<string | null>(null);
  const ports = node[direction]?.length?node[direction]:[];
  const input = direction === 'inputs';
  const label = input ? ui('입력') : ui('출력');
  const outcomeLabels = new Map(node.outputs?.flatMap(p => p.when && p.outcomeLabel ? [[p.when,p.label] as const] : []));
  const results = node.kind === 'approval' ? approvalResults : node.kind === 'decision' ? (node.outcomes ?? []) : [];
  const [error, setError] = useState('');
  function change(what: PortChange) {
    const result = changePort(doc, node.id, direction, what);
    setError(result.error ?? '');
    if (result.ops?.length) edit(result.ops);
  }
  function finishDrag() {
    dragId.current = null;
    setDragOver(null);
  }
  function move(id: string, to: number) {
    const from = ports.findIndex((port) => port.id === id);
    if (from >= 0 && to >= 0 && to < ports.length && from !== to) change({ kind: 'move', id, by: to - from });
  }

  return <InspectorSection title={ports.length ? ui(input ? (ports.length===1?'입력 1개':'입력 {0}개') : (ports.length===1?'출력 1개':'출력 {0}개'),canvasNumber(ports.length)) : label} defaultOpen={ports.length > 0}>
    {node.kind === 'group' && <p className="inspect-hint">{input
      ? ui('바깥에서 들어온 선을 안쪽 노드로 잇습니다.')
      : ui('안쪽 노드의 결과를 바깥으로 보냅니다.')}</p>}
    {ports.length === 0 && <div className="inspect-port-default">
      <EditableField bare label={ui('{0} 이름',numberedPort(direction,1))} value="" placeholder={numberedPort(direction,1)} save={(text) => text && change({ kind: 'rename', id: implicitPort(direction).id, label: text })} />
    </div>}
    {error && <p className="field-error" role="alert">{ui(error)}</p>}
    <div className="inspect-port-list">
      {ports.map((port, index) => <PortRow key={port.id} guest={guest} port={port} label={numberedPort(direction,index+1)}
        direction={direction} kind={node.kind} results={results} outcomeLabels={outcomeLabels} dragOver={dragOver === port.id}
        startDrag={(event) => {
          dragId.current = port.id;
          event.dataTransfer.effectAllowed = 'move';
          event.dataTransfer.setData('text/plain', port.id);
        }}
        endDrag={finishDrag}
        allowDrop={(event) => {
          if (!dragId.current || dragId.current === port.id) return;
          event.preventDefault();
          event.dataTransfer.dropEffect = 'move';
          setDragOver(port.id);
        }}
        drop={(event) => {
          if (!dragId.current) return;
          event.preventDefault();
          move(dragId.current, index);
          finishDrag();
        }}
        move={(offset) => move(port.id, index + offset)}
        update={(next) => next.label !== port.label ? change({ kind: 'rename', id: port.id, label: next.label })
          : edit([{ op: 'node.update', id: node.id, set: { [direction]: ports.map((item) => item.id === next.id ? next : item) } }])}
        remove={() => change({ kind: 'remove', id: port.id })} />)}
    </div>
    {canAddPort(node, direction) && <button type="button" className="inspect-action" onClick={() => change({ kind: 'add' })}><Icon name="plus" />{input ? ui('입력 추가') : ui('출력 추가')}</button>}
  </InspectorSection>;
}

type Access = { guest?: boolean; locked?: boolean };
type Asking = { ask?: () => void };
/** Who made it, shown under its name. The rest of its story comes last. */
type Told = { byline?: ReactNode; story?: ReactNode };
const AskButton = ({ ask }: Asking) => ask ? <button type="button" className="ask-here" onClick={ask}><Icon name="comment" size={14} />{ui('AI에게 묻기')}</button> : null;

function NodeProperties({ doc, node, edit, guest, locked, api, ask, byline, story }: Access & Asking & Told & { api?: Api; doc: FlowDoc; node: FlowNode; edit: (ops: Op[]) => boolean }) {
  const update = (set: Partial<Omit<FlowNode, 'id'>>) => edit([{ op: 'node.update', id: node.id, set }]);
  const { theme } = useCanvasTheme(doc.flow);
  const resolved = resolveNodeStyle(node, theme);
  const work = workOf(node), group = node.kind === 'group';
  // A step says what to do. Everything else has room for a description.
  const idea = node.kind === 'draft' || node.kind === 'note' && work !== 'write' || group || node.kind === 'gate' || node.kind === 'start' || node.kind === 'end' || node.kind === 'task' || node.kind === 'decision' && !!node.rule;
  const choices = workNames.map(([name,text]): [Work,string] => [name,ui(text)]);
  const options = choices.some(([name]) => name === work) ? choices : [[work, kindLabels[node.kind]] as [Work, string], ...choices];

  return <>
    <div className="inspector-heading">
      <div><span className="kind-tag"><i style={{ backgroundColor: resolved.fill }} />{work === 'write' ? ui('직접 적기') : kindLabels[node.kind]}</span><h2>{itemTitle(node.title)}</h2></div>
      <AskButton ask={ask} />
    </div>
    {byline}
    <InspectorSection title={ui('기본')}>
      <ConflictEditableField label="제목" value={node.title} save={(title) => update({ title })} />
      {(group&&!node.part||node.stageRef)&&<ConflictEditableField label="역할" value={node.role??''} save={role=>update({role})}/>}
      {!group && !guest && !node.part && <SelectField label={ui('누가 할까요?')} value={work} options={options.filter(([name]) => name !== 'group')}
        save={(next) => edit(setWork(doc, node.id, next as Work))} />}
      {group && node.part && <CompiledText doc={doc} node={node} edit={edit} />}
      {idea && !node.part && <ConflictEditableField label="설명" value={ideaText(node.body)} rows={3}
        save={(body) => update({ body: updateIdeaText(node.body, body) })} placeholder={ui('떠오른 내용을 적어 주세요.')} />}
      <WorkFields doc={doc} node={node} edit={edit} api={api} guest={guest} />
    </InspectorSection>
    {story}
    {!guest && <ExecutionFields node={node} update={update} flow={doc.flow.id} api={api} />}
    {!locked && !node.part && node.kind !== 'note' && node.kind !== 'gate' && <>
      {node.kind !== 'start' && <PortSection doc={doc} node={node} direction="inputs" edit={edit} guest={guest} />}
      {node.kind !== 'end' && <PortSection doc={doc} node={node} direction="outputs" edit={edit} guest={guest} />}
    </>}
    {(group ? !locked : !guest && (isWork(node) || node.kind === 'gate')) && <InspectorSection title={group ? ui('그룹') : ui('모이는 선과 반복')} defaultOpen={group}>
      {group ? <>
        <label className="check-row"><input type="checkbox" checked={Boolean(node.collapsed)}
          onChange={(event) => update({ collapsed: event.target.checked })} />{ui('접어 두기')}</label>
        <button type="button" className="inspect-action" aria-label={ui('그룹 풀기')}
          onClick={() => { const result = unwrap(doc, node.id); if (result.error === undefined) edit(result.ops); }}><Icon name="ungroup" />{ui('그룹 풀기')}</button>
      </> : <>
        {node.kind !== 'gate' && <SelectField label={ui('선이 여럿 들어올 때')} value={node.join ?? ''} pendingLabel={ui('자동')}
          options={[['any', ui('하나만 와도 시작')], ['all', ui('모두 온 뒤 시작')]]}
          save={(join) => update({ join: join as FlowNode['join'] })} />}
        <NumberField label={ui('되풀이 상한(번)')} value={node.max_visits} fallback={1} min={1} save={(max_visits) => update({ max_visits })} />
      </>}
    </InspectorSection>}
  </>;
}

function EdgeProperties({ doc, edge, from, to, edit, locked, ask, byline, story }: Asking & Told & { locked?: boolean; doc: FlowDoc; edge: FlowEdge; from?: FlowNode; to?: FlowNode; edit: (ops: Op[]) => boolean }) {
  const update = (set: Partial<Omit<FlowEdge, 'id'>>) => edit([{ op: 'edge.update', id: edge.id, set }]);
  const source = from ?? doc.nodes.find((node) => node.id === edge.source);
  const target = to ?? doc.nodes.find((node) => node.id === edge.target);
  const sourceTitle = itemTitle(source?.title);
  const targetTitle = itemTitle(target?.title);

  function portSelector(side: 'source' | 'target') {
    const node = side === 'source' ? source : target;
    const other = side === 'source' ? target : source;
    const list = endpointPortList(node, other, side, edgePort(doc,edge,side).inner);
    const explicit = node?.[list];
    const ports = explicit?.length ? explicit : [implicitPort(list)];
    const key = side === 'source' ? 'source_port' : 'target_port';
    const value = edge[key] ?? ports[0].id;
    const options = ports.map((port,index): [string,string] => [
      port.id,
      !explicit?.length ? ui(list==='inputs'?'기본 입력':'기본 출력')
        : port.label.trim() ? portCaption(port,list,index+1) : ui('이름 없는 연결점'),
    ]);
    if (!ports.some((port) => port.id === value)) options.unshift([value, ui('없는 연결점')]);
    return <SelectField label={side === 'source' ? ui('출발') : ui('도착')} value={value} options={options}
      save={(id) => update({ [key]: id })} />;
  }

  return <>
    <div className="inspector-heading">
      <div><span className="kind-tag"><Icon name="link" size={12} />{ui('연결선')}</span>
        <h2 className="inspect-edge-title"><span>{sourceTitle}</span><Icon name="arrowRight" /><span>{targetTitle}</span></h2></div>
      <AskButton ask={ask} />
    </div>
    {byline}
    <InspectorSection title={ui('기본')}>
      <ConflictEditableField label="선 이름" value={edge.label} save={(label) => update({ label })} />
      {!locked && (source?.kind === 'approval' ? <SelectField label={ui('조건')} value={edge.when ?? ''} save={(when) => update({ when })}
        options={approvalWhenOptions(edge.when)} /> :
      <ConflictEditableField label="조건" value={edge.when ?? ''} save={(when) => update({ when })}
        hint={source?.kind === 'decision' ? ui('출발 노드의 결과값과 일치해야 합니다.') : undefined} />)}
      <ConflictEditableField label="의미" value={edge.description ?? ''} rows={3}
        hint={ui('LLM과 사람이 읽는 이 선의 정의를 적어 주세요.')} save={(description) => update({ description })} />
      {!locked && <SelectField label={ui('선 유형')} value={edge.type ?? ''} save={(type) => update({ type })}
        options={[['', ui('없음')], ...(doc.flow.edge_types ?? []).map(({ id, name }): [string, string] => [id, name || ui('이름 없음')])]} />}
    </InspectorSection>
    {!locked && (source?.outputs?.length || source?.inputs?.length || target?.inputs?.length || target?.outputs?.length) ? <InspectorSection title={ui('연결점')}>
      {portSelector('source')}
      {portSelector('target')}
    </InspectorSection> : null}
    {story}
  </>;
}

/** A linked board has nothing to set here. Everything it shows is that of the original. */
function LinkProperties({ doc, node, original, remove }: LinkActions & { doc: FlowDoc; node: FlowNode }) {
  const note = linkNote(node, doc.nodes.filter((item) => item.group === node.id).length);
  return <>
    <div className="inspector-heading"><div><span className="kind-tag"><Icon name="link" size={12} />{ui('링크한 보드')}</span><h2>{itemTitle(node.title)}</h2></div></div>
    <InspectorSection title={ui('링크')}>
      {note && <p className="field-error" role="status">{note}</p>}
      <p className="inspect-hint">{ui('다른 보드를 그대로 보여 줍니다. 이름과 안쪽 내용은 원본에서 바꾸고, 원본이 바뀌면 여기에도 바로 반영됩니다.')}</p>
      {original && <button type="button" className="inspect-action" onClick={original}><Icon name="pencil" />{ui('원본 편집')}</button>}
      {remove && <><button type="button" className="inspect-action inspect-remove" onClick={remove}><Icon name="trash" />{ui('링크 빼기')}</button>
        <p className="inspect-hint">{ui('이 보드에서만 빠집니다. 원본은 그대로 남습니다.')}</p></>}
    </InspectorSection>
  </>;
}

type LinkActions = { /** Asks, and then opens the original. */ original?: () => void; remove?: () => void };
export function Properties({ doc, node, edge, from, to, edit, guest, locked, api, ask, byline, story, link }: Access & Asking & Told & {
  /** Given for a linked board. */
  link?: LinkActions;
  api?: Api; doc: FlowDoc; node?: FlowNode; edge?: FlowEdge; from?: FlowNode; to?: FlowNode; edit: (ops: Op[]) => boolean;
}) {
  return <div className="inspect">
    {node?.link ? <LinkProperties key={node.id} doc={doc} node={node} {...link} /> : node ? <NodeProperties key={node.id} doc={doc} node={node} edit={edit} guest={guest} locked={locked} api={api} ask={ask} byline={byline} story={story} />
      : edge ? <EdgeProperties key={edge.id} doc={doc} edge={edge} from={from} to={to} edit={edit} locked={locked} ask={ask} byline={byline} story={story} />
        : <div className="inspector-heading"><div><h2>{itemTitle(doc.flow.title)}</h2>
          <p className="muted">{ui('노드나 선을 고르면 여기서 내용을 고칩니다.')}</p></div></div>}
  </div>;
}

/** How things look: what is selected, or the board behind it. */
export function Appearance({ doc, node, edge, edit }: { doc: FlowDoc; node?: FlowNode; edge?: FlowEdge; edit: (ops: Op[]) => boolean }) {
  const { theme } = useCanvasTheme(doc.flow);
  const item = node ?? edge, [board, setBoard] = useState(false);
  const all = !item || board;
  return <div className="inspect">
    {item && <div className="look-at"><div className="segmented wide" role="group" aria-label={ui('무엇의 모양')}>
      <button type="button" aria-pressed={!board} onClick={() => setBoard(false)}>{node ? node.kind === 'group' ? ui('고른 그룹') : ui('고른 노드') : ui('고른 선')}</button>
      <button type="button" aria-pressed={board} onClick={() => setBoard(true)}>{ui('보드 전체')}</button>
    </div></div>}
    {all ? <StylePanel key={doc.flow.id} doc={doc} edit={edit} /> : node?.link ? <p className="inspect-hint">{ui('링크한 보드의 모양은 원본 보드를 따릅니다.')}</p> : node ? <Fragment key={node.id}>
      <NodeStyleFields node={node} theme={theme} layout={doc.flow.layout} skin={node.kind === 'group' ? undefined : skinOf(doc.flow.canvas)} update={(set) => edit([{ op: 'node.update', id: node.id, set } as Op])} />
      <SwatchSection doc={doc} target="node" name={node.title.trim() || ui('새 노드 견본')} style={node.style} edit={edit}
        apply={(swatch) => edit([{ op: 'node.update', id: node.id, set: { style: { ...swatch.node } } }])} />
    </Fragment> : edge && <Fragment key={edge.id}>
      <InspectorSection title={ui('선')}>
        <EdgeStyleFields theme={theme} style={edge.style} resolved={resolveEdgeStyle(edge, doc.flow, theme)} save={(style) => edit([{ op: 'edge.update', id: edge.id, set: { style } }])} />
      </InspectorSection>
      <SwatchSection doc={doc} target="edge" name={edge.label.trim() || ui('새 선 견본')} style={edge.style} edit={edit}
        apply={(swatch) => edit([{ op: 'edge.update', id: edge.id, set: { style: { ...swatch.edge } } }])} />
    </Fragment>}
  </div>;
}
