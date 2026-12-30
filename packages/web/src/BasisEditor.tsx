import { ui } from './i18n.ts';
import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { appLocales, tr, type FlowDoc, type FlowNode, type Op } from '@aflow/core';
import { basisEdit, basisUsage } from './basisUsage.ts';
import { displayNumber } from './commentTarget.ts';
import { nodeIndex } from './diagram.ts';
import './basisEditor.css';

type Props = {
  doc: FlowDoc;
  node: FlowNode;
  edit: (ops: Op[]) => boolean;
  close: () => void;
  go: (id: string) => void;
};

type Hop = { from: string; to: string };
function keepComposition(event: KeyboardEvent<HTMLInputElement>) {
  if (event.key === 'Enter' && (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229)) event.preventDefault();
}
const unnamed = (node: FlowNode) => node.kind === 'group' ? '이름 없는 그룹' : '이름 없는 항목';
const nameOf = (node: FlowNode) => node.title.trim() ? node.title : ui(unnamed(node));
const fold = (value: string) => value.normalize('NFC').toLowerCase();
const matches = (node: FlowNode, query: string) => node.title.trim()
  ? fold(node.title).includes(query)
  : appLocales.some(locale => fold(tr(locale, unnamed(node))).includes(query));

export function BasisEditor(props: Props) {
  return <BoardBasisEditor key={props.doc.flow.id} {...props} />;
}

function BoardBasisEditor({ doc, node, edit, close, go }: Props) {
  const [trail, setTrail] = useState<Hop[]>([]);
  const nodes = useMemo(() => nodeIndex(doc), [doc]);
  const usage = useMemo(() => basisUsage(doc), [doc]);
  const panel = useRef<HTMLElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const titleId = useId();
  const lastHop = trail.at(-1);
  const previous = lastHop?.to === node.id ? nodes.get(lastHop.from) : undefined;
  useEffect(() => {
    panel.current?.scrollTo(0, 0);
    heading.current?.focus({ preventScroll: true });
  }, [node.id]);

  function visit(id: string) {
    if (id === node.id || !nodes.has(id)) return;
    setTrail(current => [...(current.at(-1)?.to === node.id ? current : []), { from: node.id, to: id }]);
    go(id);
  }

  return <aside ref={panel} className="basis-editor nodrag nopan nowheel" data-brain-detail aria-labelledby={titleId}
    onKeyDown={event => {
      if (event.key !== 'Escape' || event.defaultPrevented || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
      event.preventDefault();
      event.stopPropagation();
      close();
    }}
    onPointerMove={event => event.stopPropagation()}>
    <header className="basis-editor-header">
      <h2 id={titleId} ref={heading} tabIndex={-1}>{ui('근거 편집')}</h2>
      <button type="button" onClick={close}>{ui('닫기')}</button>
    </header>
    <p className="basis-editor-title">{nameOf(node)}</p>
    {previous && <button className="basis-editor-back" type="button" onClick={() => {
      setTrail(current => current.slice(0, -1));
      go(previous.id);
    }}>{ui(previous.kind === 'group' ? '이전 그룹으로 돌아가기 · {0}' : '원본 항목으로 돌아가기 · {0}',nameOf(previous))}</button>}
    <BasisActions key={node.id} {...{ doc, node, nodes, usage, edit, visit }}
      restoreFocus={() => heading.current?.focus({ preventScroll: true })} />
  </aside>;
}

function BasisActions({ doc, node, nodes, usage, edit, visit, restoreFocus }: Pick<Props, 'doc' | 'node' | 'edit'> & {
  nodes: Map<string, FlowNode>;
  usage: Map<string, string[]>;
  visit: (id: string) => void;
  restoreFocus: () => void;
}) {
  const [groupId, setGroupId] = useState(node.group ?? '');
  const [existingOpen, setExistingOpen] = useState(false);
  const [existingId, setExistingId] = useState('');
  const [query, setQuery] = useState('');
  const [title, setTitle] = useState('');
  const [notice, setNotice] = useState('');
  const isGroup = node.kind === 'group';
  const target = isGroup ? node : nodes.get(groupId);
  const group = target?.kind === 'group' ? target : undefined;
  const references = new Set(group?.basis);
  const sources = [...new Set(node.basis)].flatMap(id => {
    const source = nodes.get(id);
    return source && usage.get(id)?.includes(node.id) ? [source] : [];
  });
  const readers = usage.get(node.id) ?? [];
  const needle = fold(query.trim());
  const groups = isGroup ? [] : doc.nodes.filter(item => item.kind === 'group' && !item.link);
  const options = group && existingOpen ? doc.nodes.filter(item => item.id !== group.id && !references.has(item.id) &&
    matches(item, needle)) : [];
  const selected = options.find(item => item.id === existingId);

  function apply(id: string, change: Parameters<typeof basisEdit>[2], message: string) {
    const ops = basisEdit(doc, id, change);
    if (!ops.length || !edit(ops)) {
      setNotice('편집하지 못했습니다. 보드와 근거 연결을 확인하세요.');
      return false;
    }
    setNotice(message);
    return true;
  }

  function unlink(id: string, sourceId: string) {
    if (apply(id, { type: 'unlink', id: sourceId }, '근거 참조를 해제했습니다.')) restoreFocus();
  }

  return <>
    {isGroup && <section>
      <h3>{ui('연결된 근거 {0}개',displayNumber(sources.length))}</h3>
      {sources.length === 0 && <p>{ui('이 그룹에 연결된 근거가 없습니다.')}</p>}
      <ul>{sources.map(source => <li key={source.id}>
        <button className="basis-editor-item" type="button" onClick={() => visit(source.id)}>
          <span>{nameOf(source)}</span>
          <small>{ui('사용처 {0}곳',displayNumber(usage.get(source.id)?.length??0))}</small>
        </button>
        <button type="button" onClick={() => unlink(node.id, source.id)}
          aria-label={ui('{0} 참조 해제',nameOf(source))}>{ui('해제')}</button>
      </li>)}</ul>
    </section>}
    {(!isGroup || readers.length > 0) && <section>
      <h3>{ui('사용처 {0}곳',displayNumber(readers.length))}</h3>
      {readers.length === 0 && <p>{ui('이 항목을 근거로 쓰는 그룹이 없습니다.')}</p>}
      <ul>{readers.map(id => <li key={id}>
        <button className="basis-editor-item" type="button" onClick={() => visit(id)}>{nameOf(nodes.get(id)!)}</button>
        <button type="button" onClick={() => unlink(id, node.id)}
          aria-label={ui('{0}에서 참조 해제',nameOf(nodes.get(id)!))}>{ui('해제')}</button>
      </li>)}</ul>
    </section>}
    {!isGroup && <section>
      {groups.length ? <label>{ui('근거를 추가할 그룹')}
        <select value={group?.id ?? ''} onChange={event => {
          setGroupId(event.target.value);
          setExistingId('');
          setNotice('');
        }}>
          <option value="">{ui('그룹을 선택하세요')}</option>
          {groups.map(item => <option key={item.id} value={item.id}>{nameOf(item)}</option>)}
        </select>
      </label> : <p>{ui('근거를 연결하려면 그룹을 먼저 만드세요.')}</p>}
      {group && <button type="button" disabled={references.has(node.id)}
        onClick={() => apply(group.id, { type: 'link', id: node.id }, '이 항목을 근거로 연결했습니다.')}>
        {ui(references.has(node.id) ? '이 그룹에서 사용 중' : '이 항목을 근거로 연결')}
      </button>}
    </section>}
    {group && <>
      <details onToggle={event => setExistingOpen(event.currentTarget.open)}>
        <summary>{ui('기존 근거 연결')}</summary>
        <form onSubmit={event => {
          event.preventDefault();
          if (selected && apply(group.id, { type: 'link', id: selected.id }, '기존 항목을 근거로 연결했습니다.')) setExistingId('');
        }}>
          <label>{ui('항목 검색')}<input type="search" onKeyDown={keepComposition} value={query} onChange={event => setQuery(event.target.value)} /></label>
          <label>{ui('근거 항목')}
            <select value={selected?.id ?? ''} onChange={event => setExistingId(event.target.value)}>
              <option value="">{ui(options.length ? '항목을 선택하세요' : '연결할 항목이 없습니다')}</option>
              {options.map(item => <option key={item.id} value={item.id}>{nameOf(item)}{item.group && nodes.has(item.group) ? ' · ' + nameOf(nodes.get(item.group)!) : ''}</option>)}
            </select>
          </label>
          <button type="submit" disabled={!selected}>{ui('연결하기')}</button>
        </form>
      </details>
      <details>
        <summary>{ui('새 근거 추가')}</summary>
        <form onSubmit={event => {
          event.preventDefault();
          if (apply(group.id, { type: 'create', title }, '새 근거를 연결했습니다.')) setTitle('');
        }}>
          <label>{ui('새 근거 이름')}<input autoComplete="off" onKeyDown={keepComposition} value={title} onChange={event => setTitle(event.target.value)} /></label>
          <button type="submit" disabled={!title.trim()}>{ui('만들고 연결')}</button>
        </form>
      </details>
    </>}
    <p className="basis-editor-status" role="status">{ui(notice)}</p>
  </>;
}
