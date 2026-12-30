import { ui, getAppLocale } from './i18n.ts';
import { useEffect, useState } from 'react';
import type { Flow, FlowDoc, FlowNode, Op } from '@aflow/core';
import type { Api } from './api.ts';
import type { Project } from './Projects.tsx';
import type { Target } from './diagram.ts';
import { Icon } from './icons.tsx';
import {
  appendIdeaSource, newIdea, readIdeaSources, sourceTitle, ideaText, updateIdeaText,
  flowSourceStatus, loadFlowSource, newFlowIdea, readFlowSource, type FlowLoad, type FlowSource,
} from './ideaTools.ts';
import './ideas.css';

type Props = {
  doc: FlowDoc;
  node?: FlowNode;
  edit: (ops: Op[]) => boolean;
  api: Api;
  projects: Project[];
  flows: Flow[];
  select: (target: Target | null) => void;
  focus: (target: Target) => void;
  openSource: (flowId: string, nodeId?: string) => void;
};

function sourceBoards(projects: Project[], flows: Flow[], currentId: string) {
  const owners = new Map<string, { index: number; primary: boolean }>();
  projects.forEach((project, index) => {
    for (const { flow_id, primary } of project.links) {
      const owner = owners.get(flow_id);
      if (!owner || (primary && !owner.primary)) owners.set(flow_id, { index, primary });
    }
  });
  const groups = new Map<number, Flow[]>();
  for (const flow of flows) {
    if (flow.id === currentId) continue;
    const index = owners.get(flow.id)?.index ?? -1;
    const group = groups.get(index);
    if (group) group.push(flow);
    else groups.set(index, [flow]);
  }
  return [...groups].sort(([a], [b]) => (a < 0 ? projects.length : a) - (b < 0 ? projects.length : b));
}

const sourceStatus = {
  loading: '원본 확인 중', missing: '원본 없음', forbidden: '접근 제한', error: '원본 확인 실패',
  current: '원본과 일치', updated: '원본 갱신됨',
};

function useFlowSource(api: Api, flowId: string, currentId: string, includeNodes = false) {
  const [load, setLoad] = useState<FlowLoad>({ status: 'loading' });
  const [attempt, retry] = useState(0);
  useEffect(() => {
    let active = true;
    void loadFlowSource(api.getFlow, flowId, currentId, includeNodes).then(result => {
      if (active) setLoad(result);
    });
    return () => { active = false; };
  }, [api, flowId, currentId, includeNodes, attempt]);
  return { load, refresh: () => {
    setLoad({ status: 'loading' });
    retry(n => n + 1);
  } };
}

const count = (value: number) => new Intl.NumberFormat(getAppLocale()).format(value);

function FlowSummary({ source }: { source: FlowSource }) {
  return <>
    <strong>{source.title}</strong>
    <small>{ui('노드 {0}개 · 관계선 {1}개 · r{2}', count(source.nodeCount), count(source.edgeCount), source.rev)}</small>
  </>;
}

function FlowReference({ api, saved, currentId, openSource }: Pick<Props, 'api' | 'openSource'> & {
  saved: FlowSource; currentId: string;
}) {
  const { load, refresh } = useFlowSource(api, saved.flowId, currentId);
  const status = flowSourceStatus(saved, load);
  return <section className="idea-source idea-flow-card" aria-label={ui("참조 보드")}>
    <span role="status">{ui('보드 · {0}', ui(sourceStatus[status]))}</span>
    <FlowSummary source={load.status === 'ready' ? load.source : saved} />
    {status === 'updated' && <small>{ui('추가 당시 r{0} · {1}', saved.rev, saved.title)}</small>}
    {load.status !== 'ready' && <small>{ui("추가 당시 정보입니다.")}</small>}
    <div className="idea-action-row">
      <button type="button" disabled={load.status !== 'ready'} onClick={() => openSource(saved.flowId)}>{ui("원본 보드 열기")}</button>
      <button type="button" className="link-button" disabled={load.status === 'loading'} onClick={refresh}>{ui("다시 확인")}</button>
    </div>
  </section>;
}

type PickerProps = Pick<Props, 'doc' | 'node' | 'api'> & {
  apply: (ops: Op[], nodeId: string) => boolean; commit: (ops: Op[]) => boolean;
};

function SourceChoices({ doc, node, api, flowId, apply, commit }: PickerProps & { flowId: string }) {
  const { load, refresh } = useFlowSource(api, flowId, doc.flow.id, true);
  const [picked, setPicked] = useState('');
  if (load.status !== 'ready') return <div className="idea-action-row">
    <span className="inspect-hint" role="status">{ui(sourceStatus[load.status])}</span>
    {load.status !== 'loading' && <button type="button" onClick={refresh}>{ui("다시 확인")}</button>}
  </div>;
  const references = load.references ?? [];
  const source = references.find(({ nodeId }) => nodeId === picked);
  const nextBody = source && node ? appendIdeaSource(node.body, source) : undefined;

  return <>
    <div className="idea-source">
      <FlowSummary source={load.source} />
      <button type="button" onClick={() => {
        const created = newFlowIdea(doc, load.source);
        if (created) apply(created.ops, created.id);
      }}>{ui("보드 전체를 한 노드로 추가")}</button>
    </div>
    <label className="field">
      <span>{ui("개별 노드 참조")}</span>
      <select value={source?.nodeId ?? ''} disabled={!references.length} onChange={({ target }) => setPicked(target.value)}>
        <option value="">{references.length ? ui('노드 선택') : ui('참조할 수 있는 원본 노드 없음')}</option>
        {references.map((item) => <option key={item.nodeId} value={item.nodeId}>{item.title}{references.some(other=>other.nodeId!==item.nodeId&&other.title===item.title)?' · '+item.nodeId.slice(-5):''}</option>)}
      </select>
    </label>
    {source && <>
      <p className="inspect-hint">{ui('원본 판본 r{0} · 노드 {1}', source.rev, source.nodeId)}</p>
      <div className="idea-action-row">
        <button type="button" onClick={() => {
          const created = newIdea(doc, source.title, source);
          if (created && apply(created.ops, created.id)) setPicked('');
        }}>{ui("참조 노드 추가")}</button>
        {node && <button type="button" disabled={nextBody === node.body} onClick={() => {
          if (nextBody !== undefined && nextBody !== node.body) commit([{ op: 'node.update', id: node.id, set: { body: nextBody } }]);
        }}>{nextBody === node.body ? ui('이 판본 참조 중') : ui('선택 노드에 참조 추가')}</button>}
      </div>
    </>}
  </>;
}

function ReferencePicker({ projects, flows, ...props }: PickerProps & Pick<Props, 'projects' | 'flows'>) {
  const [picked, setPicked] = useState('');
  const currentId = props.doc.flow.id;
  const groups = sourceBoards(projects, flows, currentId);
  const board = flows.find(f => f.id === picked && f.id !== currentId);

  return <div className="idea-fields">
    <label className="field">
      <span>{ui("다른 보드 참조")}</span>
      <select value={board?.id ?? ''} disabled={!groups.length} onChange={({ target }) => setPicked(target.value)}>
        <option value="">{groups.length ? ui('원본 보드 선택') : ui('참조할 다른 보드 없음')}</option>
        {groups.map(([index, entries]) => <optgroup key={index}
          label={index < 0 ? ui('프로젝트 미지정') : projects[index].name ? sourceTitle(projects[index].name!) : ui('프로젝트 {0}', count(index + 1))}>
          {entries.map((flow) => <option key={flow.id} value={flow.id}>{sourceTitle(flow.title)}{entries.some(other=>other.id!==flow.id&&other.title===flow.title)?' · '+flow.id.slice(-5):''}</option>)}
        </optgroup>)}
      </select>
    </label>
    {board && <SourceChoices key={board.id + ':' + board.rev} {...props} flowId={board.id} apply={(ops, id) => {
      if (!props.apply(ops, id)) return false;
      setPicked('');
      return true;
    }} />}
  </div>;
}

export function IdeaTools({ doc, ...props }: Props) {
  return <IdeaPanel key={doc.flow.id} doc={doc} {...props} />;
}

function IdeaPanel({ doc, node, edit, api, projects, flows, select, focus, openSource }: Props) {
  const saved = node && readFlowSource(node.body);
  const original = saved && flows.find(flow => flow.id === saved.flowId);
  const [rejected, setRejected] = useState(false);
  const references = node ? readIdeaSources(node.body) : [];
  function commit(ops: Op[]) {
    const accepted = edit(ops);
    setRejected(!accepted);
    return accepted;
  }
  function apply(ops: Op[], nodeId: string) {
    if (!commit(ops)) return false;
    const target: Target = { type: 'node', id: nodeId };
    select(target);
    focus(target);
    // Only a local, explicit add should transfer keyboard focus.
    document.querySelector<HTMLElement>('.editor-mount .canvas')?.focus({preventScroll:true});
    return true;
  }

  return <>
    {saved && saved.flowId !== doc.flow.id && <FlowReference key={saved.flowId + ':' + original?.rev}
      api={api} saved={saved} currentId={doc.flow.id} openSource={openSource} />}
    <details open={!!references.length} className="idea-tools inspect-section">
      <summary><h3>{ui("다른 보드 참조")} <Icon name="chevronRight" size={14} /></h3></summary>
      <div className="idea-tools-body">
        {rejected && <p className="field-error" role="alert">{ui("편집을 반영할 수 없습니다. 보드 상태를 확인해 주세요.")}</p>}
        <ReferencePicker doc={doc} node={node} api={api} projects={projects} flows={flows} apply={apply} commit={commit} />
        {node&&references.map((ref,index)=><button type="button" key={index} onClick={()=>commit([{op:'node.update',id:node.id,
          set:{body:updateIdeaText(node.body,ideaText(node.body),index)}}])}>{ui('참조 {0} 해제', count(index + 1))}</button>)}
      </div>
    </details>
  </>;
}
