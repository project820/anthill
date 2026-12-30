import {
  EDGE_PATTERNS, SKINS, THEMES, contrastText, dashArray, getTheme, localeTag, newId, resolveEdgeStyle, skinOf,
  type EdgeStyle, type EdgeType, type FlowDoc, type Op, type ResolvedEdgeStyle, type SkinId, type StyleSwatch, type Theme,
} from '@aflow/core';
import { useEffect, useId, useLayoutEffect, useRef, useState, type HTMLInputTypeAttribute, type ReactNode } from 'react';
import { ConflictField, fieldConflicts, useFieldKey } from './titleConflicts.tsx';
import { deleteEdgeTypeOps } from './field-values.ts';
import { followsSystem, systemAppearance, useCanvasTheme } from './canvasTheme.ts';
import { Icon, SocketGlyph } from './icons.tsx';
import { getAppLocale, ui } from './i18n.ts';
import { shapePath } from './shapes.ts';

type EditableFieldProps = {
  label: string; value: string; save: (next: string) => unknown; validate?: (next: string) => void;
  rows?: number; type?: HTMLInputTypeAttribute; hint?: string; placeholder?: string; mono?: boolean;
  min?: number; bare?: boolean;
};

type FieldFailure = 'conflict' | 'save' | 'validation';

function validationMessage(validate: EditableFieldProps['validate'], value: string) {
  try {
    validate?.(value);
    return '';
  } catch (error) {
    return (error as Error).message;
  }
}

function composingKey(event: KeyboardEvent, composing: boolean) {
  return composing || event.isComposing || event.keyCode === 229;
}

// The conflict key must stay the same when the person editing switches languages.
export function ConflictEditableField({ label, ...props }: EditableFieldProps) {
  return <ConflictField source={label}><EditableField {...props} label={ui(label)} /></ConflictField>;
}

export function EditableField({ label, value, save, validate, rows, type = 'text', hint, placeholder, mono, min, bare }: EditableFieldProps) {
  const key = useFieldKey(label);
  const [local, setLocal] = useState<string | null>(() => key ? fieldConflicts.get(key) ?? null : null);
  const [failure, setFailure] = useState<FieldFailure | null>(local === null ? null : 'conflict');
  const error = failure === 'conflict' ? ui('다른 창에서 수정했습니다. 현재 값과 초안을 비교하세요.')
    : failure === 'save' ? ui('저장하지 못했습니다. 초안을 확인하고 다시 적용하세요.')
    : failure === 'validation' && local !== null ? validationMessage(validate, local) : '';
  const id = useId();
  const timer = useRef<number>(undefined);
  const draft = useRef<string | null>(local);
  const base=useRef(value),composing=useRef(false);
  const saveLatest = useRef(save);
  const currentValue = useRef(value);
  useLayoutEffect(() => {
    saveLatest.current = save;
    currentValue.current = value;
    if (key && draft.current !== null && draft.current !== value && base.current !== value) {
      fieldConflicts.set(key, draft.current);
      setFailure('conflict');
    }
  }, [save, value, key]);

  function resolve() {
    if (key) fieldConflicts.delete(key);
    setFailure(null);
  }

  function flush() {
    window.clearTimeout(timer.current);
    const next = draft.current;
    if(next===null||composing.current)return;
    if((key && fieldConflicts.has(key)) || (next!==currentValue.current&&base.current!==currentValue.current)){
      if (key) fieldConflicts.set(key, next);
      setFailure('conflict');
      return;
    }
    if (next !== currentValue.current && saveLatest.current(next) === false) {
      if (key) fieldConflicts.set(key, next);
      setFailure('save');
      return;
    }
    draft.current = null;
    setLocal(null);
  }
  function change(next: string) {
    window.clearTimeout(timer.current);
    if(draft.current===null)base.current=currentValue.current;
    setLocal(next);
    if (composing.current) {
      draft.current = next;
      return;
    }
    if (validationMessage(validate, next)) {
      draft.current = null;
      setFailure('validation');
      return;
    }
    if (key && fieldConflicts.has(key)) fieldConflicts.set(key, next);
    else setFailure(null);
    draft.current = next;
    timer.current = window.setTimeout(flush, 400);
  }
  // Taken away while it is being written in, as when a run begins, it still hands over the last words.
  useEffect(() => () => {
    window.clearTimeout(timer.current);
    const next = draft.current;
    if (!composing.current && next !== null && next !== currentValue.current && base.current === currentValue.current && !(key && fieldConflicts.has(key))) saveLatest.current(next);
  }, []);
  const attrs = {
    id, value: local ?? value, placeholder,
    'aria-label': bare ? label : undefined,
    'aria-invalid': Boolean(error), 'aria-describedby': error ? id + '-error' : hint ? id + '-hint' : undefined,
    onChange: (event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => change(event.target.value),
    onCompositionStart:()=>{composing.current=true;window.clearTimeout(timer.current);},
    onCompositionEnd:(event:React.CompositionEvent<HTMLInputElement|HTMLTextAreaElement>)=>{
      composing.current=false;change(event.currentTarget.value);
    },
    onBlur: flush, className: mono ? 'mono' : undefined,
  };

  return <div className={bare ? 'inline-field' : 'field'}>
    {!bare && <label htmlFor={id}>{label}</label>}
    {rows ? <textarea {...attrs} rows={rows} spellCheck={!mono} /> : <input {...attrs} type={type} min={min} onKeyDown={(event) => {
      if (event.key === 'Enter' && !composingKey(event.nativeEvent, composing.current)) event.currentTarget.blur();
    }} />}
    {error && <small className="field-error" id={id + '-error'}>{error}</small>}
    {error&&draft.current!==null&&(base.current!==value || (key && fieldConflicts.has(key)))&&<div className="lab-diff" data-title-conflict={key ? 'field' : undefined}>
      <p>{ui('현재 · {0}', value)}</p>
      <button type="button" onClick={()=>{draft.current=null;setLocal(null);resolve();}}>{ui('현재 값 유지')}</button>
      <button type="button" onClick={()=>{base.current=value;resolve();flush();}}>{ui('내 초안으로 변경')}</button>
    </div>}
    {hint && !error && <small className="muted" id={id + '-hint'}>{hint}</small>}
  </div>;
}

export function InspectorSection({ title, defaultOpen = true, children }: {
  title: string; defaultOpen?: boolean; children: ReactNode;
}) {
  return <details className="inspect-section" open={defaultOpen}>
    <summary><h3>{title}<Icon name="chevronRight" /></h3></summary>
    <div className="inspect-section-body">{children}</div>
  </details>;
}

export function Choices<T extends string>({ label, options, value, save }: {
  label: string; options: { value: T; label: string; content?: ReactNode }[]; value: T; save: (value: T) => void;
}) {
  return <div className="inspect-segments" role="group" aria-label={label}>
    {options.map((option) => <button type="button" key={option.value} title={option.label} aria-label={option.label}
      aria-pressed={option.value === value} onClick={() => save(option.value)}>
      {option.content ?? option.label}
    </button>)}
  </div>;
}

export function Stepper({ label, value, min, max, save }: {
  label: string; value: number; min: number; max?: number; save: (next: number) => void;
}) {
  const format = new Intl.NumberFormat(localeTag(getAppLocale()));
  return <div className="inspect-stepper" role="group" aria-label={label}>
    <button type="button" className="icon-button" aria-label={ui('{0} 줄이기', label)} disabled={value <= min}
      onClick={() => save(Math.max(min, value - 1))}><Icon name="minus" /></button>
    <EditableField bare label={label} type="number" min={min} value={String(value)}
      validate={(text) => {
        const number = Number(text);
        if (!text || !Number.isSafeInteger(number) || number < min || (max !== undefined && number > max)) {
          throw new Error(max === undefined ? ui('{0} 이상의 정수를 입력해 주세요.', format.format(min))
            : ui('{0}~{1}의 정수를 입력해 주세요.', format.format(min), format.format(max)));
        }
      }} save={(text) => save(Number(text))} />
    <button type="button" className="icon-button" aria-label={ui('{0} 늘리기', label)}
      disabled={max !== undefined && value >= max} onClick={() => save(Math.max(min, max === undefined ? value + 1 : Math.min(max, value + 1)))}>
      <Icon name="plus" />
    </button>
  </div>;
}

function pickerValue(color: string, fallback: string) {
  if (/^#[0-9a-f]{6}$/i.test(color)) return color;
  if (/^#[0-9a-f]{3}$/i.test(color)) return '#' + [...color.slice(1)].map((part) => part.repeat(2)).join('');
  return fallback;
}

export function ColorField({ label, palette, value, resolved, save, reset, resetLabel }: {
  label: string; palette: string[]; value?: string; resolved: string; save: (color: string) => void;
  reset?: () => void; resetLabel?: string;
}) {
  const selected = value ?? (reset ? undefined : resolved);
  const selectedIndex = palette.findIndex((color) => color.toLowerCase() === selected?.toLowerCase());
  const customSelected = selected !== undefined && selectedIndex === -1;
  const resetText = resetLabel ?? ui('테마 기본');
  return <div className="inspect-color" role="group" aria-label={label}>
    <div className="inspect-label-row">
      <span className="inspect-label">{label}</span>
      <div className="inspect-color-actions">
        {reset && <button type="button" className="inspect-reset appearance-reset" aria-label={ui('{0} {1}', label, resetText)}
          aria-pressed={value === undefined} onClick={reset}>{resetText}</button>}
        <label className="inspect-color-custom" data-selected={customSelected || undefined} title={ui('색 직접 고르기')}
          style={customSelected ? { backgroundColor: resolved, color: contrastText(resolved) } : undefined}>
          <Icon name="palette" />
          <input type="color" aria-label={ui('{0} 직접 고르기', label)} value={pickerValue(resolved, palette[0] ?? resolved)}
            onChange={(event) => save(event.target.value)} />
        </label>
      </div>
    </div>
    <div className="inspect-palette">
      {palette.map((color, index) => <button type="button" className="inspect-color-chip" key={color + '-' + index}
        style={{ background: color }} title={color} aria-label={ui('{0} {1}', label, color)}
        aria-pressed={index === selectedIndex} onClick={() => save(color)} />)}
    </div>
  </div>;
}

const patterns = {
  solid: '실선', dashed: '파선', dotted: '점선', dashdot: '일점쇄선', long: '긴 파선',
} satisfies Record<ResolvedEdgeStyle['pattern'], string>;

const arrows = {
  none: '없음', end: '도착', start: '출발', both: '양쪽',
} satisfies Record<ResolvedEdgeStyle['arrow'], string>;

function EdgePreview({ color = 'currentColor', width = 2, pattern = 'solid', arrow = 'none', curve = false }: EdgeStyle & { curve?: boolean }) {
  return <svg className="inspect-edge-preview" viewBox="0 0 44 20" width="44" height="20" aria-hidden="true" focusable="false"
    fill="none" stroke={color} strokeWidth={width} strokeLinecap="round" strokeLinejoin="round">
    <path d={curve ? 'M6 13C18 13 26 7 38 7' : 'M6 10H38'} strokeDasharray={dashArray(pattern, width)} />
    {(arrow === 'start' || arrow === 'both') && <path d={curve ? 'M10 9L6 13L10 17' : 'M10 6L6 10L10 14'} />}
    {(arrow === 'end' || arrow === 'both') && <path d={curve ? 'M34 3L38 7L34 11' : 'M34 6L38 10L34 14'} />}
  </svg>;
}

export function EdgeStyleFields({ style, resolved, theme, save }: {
  style?: EdgeStyle; resolved: ResolvedEdgeStyle; theme: Theme; save: (style: EdgeStyle) => void;
}) {
  const update = (set: EdgeStyle) => save({ ...style, ...set });
  return <>
    <ColorField label={ui('색')} palette={theme.palette} value={style?.color} resolved={resolved.color} save={(color) => update({ color })}
      resetLabel={ui('기본 색')} reset={() => {
        const next = { ...style };
        delete next.color;
        save(next);
      }} />
    <div className="inspect-control-row">
      <span className="inspect-label">{ui('굵기')}</span>
      <Stepper label={ui('선 굵기')} value={resolved.width} min={1} max={8} save={(width) => update({ width })} />
    </div>
    <div className="inspect-control">
      <span className="inspect-label">{ui('패턴')}</span>
      <Choices label={ui('선 패턴')} value={resolved.pattern} save={(pattern) => update({ pattern })}
        options={EDGE_PATTERNS.map((value) => ({ value, label: ui(patterns[value]), content: <EdgePreview pattern={value} /> }))} />
    </div>
    <div className="inspect-control">
      <span className="inspect-label">{ui('화살표')}</span>
      <Choices label={ui('화살표 방향')} value={resolved.arrow} save={(arrow) => update({ arrow })}
        options={(Object.keys(arrows) as ResolvedEdgeStyle['arrow'][]).map((value) => ({
          value, label: ui(arrows[value]), content: <EdgePreview arrow={value} />,
        }))} />
    </div>
  </>;
}

function SwatchPreview({ swatch, theme }: { swatch: StyleSwatch; theme: Theme }) {
  if (swatch.target === 'edge') return <EdgePreview {...resolveEdgeStyle({ style: swatch.edge }, {}, theme)} curve />;
  const shape = swatch.node?.shape ?? theme.shape;
  const border = swatch.node?.border ?? theme.border;
  return <svg width="40" height="20" viewBox="0 0 40 20" aria-hidden="true" focusable="false">
    <path d={shapePath(shape, 40, 20, 2)} fill={swatch.node?.fill ?? theme.roles.primary}
      stroke={border} strokeWidth={border === 'none' ? 0 : Math.min(2, swatch.node?.border_width ?? theme.border_width)} />
  </svg>;
}

export function orderedSwatches(styles: StyleSwatch[] = []) {
  return [...styles].sort((a, b) => Number(Boolean(b.pinned)) - Number(Boolean(a.pinned)));
}

export function SwatchSection({ doc, target, name, style, edit, apply }: {
  doc: FlowDoc; target: StyleSwatch['target']; name: string; style: StyleSwatch['node'] | StyleSwatch['edge'];
  edit: (ops: Op[]) => boolean; apply: (swatch: StyleSwatch) => void;
}) {
  const { theme } = useCanvasTheme(doc.flow);
  const [newName, setNewName] = useState('');
  const composing = useRef(false);
  const fallbackName = name || ui(target === 'node' ? '새 노드 견본' : '새 선 견본');
  const styles = doc.flow.styles ?? [];
  const available = orderedSwatches(styles).filter((item) => item.target === target);
  function saveSwatch(event: React.FormEvent) {
    event.preventDefault();
    if (composing.current) return;
    const swatch = { id: newId('s'), name: newName.trim() || fallbackName, target, [target]: { ...style } };
    if (edit([{ op: 'flow.update', set: { styles: [...styles, swatch] } }])) setNewName('');
  }
  return <InspectorSection title={ui('견본')} defaultOpen={false}>
    <form className="inspect-control" onSubmit={saveSwatch}>
      <input aria-label={ui('새 견본 이름')} value={newName} placeholder={fallbackName}
        onChange={(event) => setNewName(event.target.value)}
        onCompositionStart={() => { composing.current = true; }}
        onCompositionEnd={() => { composing.current = false; }}
        onKeyDown={(event) => {
          if (event.key === 'Enter' && composingKey(event.nativeEvent, composing.current)) {
            if (!event.nativeEvent.isComposing) event.preventDefault();
            event.stopPropagation();
          }
        }} />
      <button type="submit" className="inspect-action appearance-action">
        <Icon name="plus" /><span>{ui('이 모양을 견본으로 저장')}</span>
      </button>
    </form>
    {available.length > 0 && <div className="inspect-swatch-list">
      {available.map((swatch) => <button className="inspect-swatch-apply" type="button" key={swatch.id}
        aria-label={ui('{0} 견본 적용', swatch.name)} onClick={() => apply(swatch)}>
        <SwatchPreview swatch={swatch} theme={theme} />
        <span>{swatch.name}</span>
        {swatch.pinned && <Icon name="pin" />}
      </button>)}
    </div>}
  </InspectorSection>;
}

function ThemePreview({ theme }: { theme: Theme }) {
  return <svg className="inspect-theme-preview" viewBox="0 0 120 42" aria-hidden="true" focusable="false">
    <rect width="120" height="42" fill={theme.canvas} />
    <path d="M37 28C46 28 42 14 50 14M76 14C84 14 82 28 91 28" fill="none" stroke={theme.ink} strokeWidth="2" />
    {([
      ['rounded', theme.roles.primary, 8, 20, 30],
      ['hexagon', theme.roles.warning, 48, 6, 30],
      ['pill', theme.roles.positive, 89, 20, 23],
    ] as const).map(([shape, fill, x, y, width], index) => <g key={shape} transform={`translate(${x} ${y})`}>
      <path d={shapePath(shape, width, 16)} fill={fill} />
      <svg x={index === 2 ? -3 : width - 6} y="4" width="8" height="8">
        <SocketGlyph size={8} fill={theme.ink} ink={contrastText(theme.ink)} />
      </svg>
    </g>)}
  </svg>;
}

const themeGroups = { light: '밝은 테마', dark: '어두운 테마', library: '외부 팔레트' } as const;
const skinLabels = {
  classic: '클래식', hobbyist: '하비스트', capsule: '캡슐', modern: '모던', colony: '콜로니',
  paragraphic: '패러그래픽', stack: '모던 스택', blueprint: '블루프린트', editorial: '에디토리얼',
  rack: '스튜디오 랙', metro: '메트로',
} satisfies Record<SkinId, string>;

export const skinLabel = (id: SkinId) => ui(skinLabels[id]);
const themeLabel = (theme: Theme) => theme.group === 'library' ? theme.name : ui(theme.name);

const grids = [
  { value: 'none', label: '없음' }, { value: 'dots', label: '점' }, { value: 'lines', label: '격자선' },
] as const;

const skinPicture = (id: string) => new URL(`./skins/${getAppLocale()}/${id}.jpg`, import.meta.url).href;
const wireChoices = [
  { value: 'auto', label: '자동' }, { value: 'blend', label: '노드 색' }, { value: 'theme', label: '테마색' },
] as const;
const wireHints = {
  auto: '가지마다 색이 달라, 만나거나 엇갈려도 따라갈 수 있습니다.',
  blend: '이어진 두 노드의 색이 선을 따라 서로 이어집니다.',
  theme: '테마가 정한 색을 그대로 씁니다.',
};

function EdgeTypeEditor({ type, theme, update, remove }: {
  type: EdgeType; theme: Theme; update: (patch: Partial<EdgeType>) => void; remove: () => void;
}) {
  const resolved = resolveEdgeStyle({ style: type.style }, {}, theme);
  const displayName = type.name || ui('이름 없음');
  return <details className="inspect-type">
    <summary aria-label={ui('{0} 선 유형 설정', displayName)}>
      <span className="inspect-type-name" title={displayName}>{displayName}</span>
      <EdgePreview {...resolved} curve />
      <span className="inspect-type-role">{ui(type.exec ? '실행 경로' : '설명용')}</span>
      <Icon name="chevronRight" className="inspect-disclosure" />
    </summary>
    <div className="inspect-type-fields">
      <EditableField label={ui('이름')} value={type.name} save={(name) => update({ name })} />
      <ConflictField source="선 유형 설명">
        <EditableField label={ui('설명')} value={type.description} rows={3} save={(description) => update({ description })} />
      </ConflictField>
      <label className="check-row"><input type="checkbox" checked={type.exec}
        onChange={(event) => update({ exec: event.target.checked })} />{ui('실행 경로')}</label>
      {!type.exec && <p className="inspect-hint">{ui('실행기가 따르지 않는 설명용 선입니다.')}</p>}
      <EdgeStyleFields theme={theme} style={type.style} resolved={resolved} save={(style) => update({ style })} />
      <button type="button" className="inspect-action appearance-action inspect-remove" aria-label={ui('{0} 선 유형 삭제', displayName)} onClick={remove}>
        <Icon name="trash" /><span>{ui('선 유형 삭제')}</span>
      </button>
    </div>
  </details>;
}

export function StylePanel({ doc, edit }: { doc: FlowDoc; edit: (ops: Op[]) => boolean }) {
  const { flow } = doc;
  const { theme } = useCanvasTheme(flow);
  const automatic = followsSystem(flow);
  const types = flow.edge_types ?? [];
  const styles = orderedSwatches(flow.styles);
  const updateFlow = (set: Extract<Op, { op: 'flow.update' }>['set']) => edit([{ op: 'flow.update', set }]);
  const updateSwatch = (id: string, patch: Partial<StyleSwatch>) =>
    updateFlow({ styles: flow.styles?.map((swatch) => swatch.id === id ? { ...swatch, ...patch } : swatch) ?? [] });

  return <>
    <div className="inspector-heading"><h2>{ui('보드 전체')}</h2><Icon name="palette" /></div>
    <InspectorSection title={ui('노드 테마')}>
      <div className="skin-grid" role="group" aria-label={ui('노드 테마')}>{SKINS.map((skin) => <button type="button" key={skin.id} aria-pressed={(skinOf(flow.canvas)?.id ?? 'classic') === skin.id}
        onClick={() => { const { skin: _, ...canvas } = flow.canvas ?? {}; updateFlow({ canvas: skin.id === 'classic' ? canvas : { ...canvas, skin: skin.id } }); }}>
        <img src={skinPicture(skin.id)} alt="" loading="lazy" /><span>{skinLabel(skin.id)}</span><small>{ui(skin.about)}</small></button>)}</div>
      <p className="inspect-hint">{ui('배치는 그대로 두고 노드와 그룹의 모습만 바꿉니다.')}</p>
    </InspectorSection>
    <InspectorSection title={ui('배경과 선')}>
      <ColorField label={ui('배경색')} palette={[...new Set([getTheme(flow.theme).canvas, ...theme.palette.slice(-5)])]} value={flow.canvas?.color}
        resolved={theme.canvas} resetLabel={ui(flow.theme == null ? '시스템 기본' : '테마 기본')}
        save={(color) => updateFlow({ canvas: { ...flow.canvas, color } })}
        reset={() => {
          const canvas = { ...flow.canvas };
          delete canvas.color;
          updateFlow({ canvas });
        }} />
      <div className="inspect-control">
        <span className="inspect-label">{ui('격자')}</span>
        <Choices label={ui('격자')} value={flow.canvas?.grid ?? theme.grid}
          options={grids.map((option) => ({ ...option, label: ui(option.label) }))}
          save={(grid) => updateFlow({ canvas: { ...flow.canvas, grid } })} />
      </div>
      <div className="inspect-control">
        <span className="inspect-label">{ui('선 색')}</span>
        <Choices label={ui('선 색')} value={flow.canvas?.wires ?? 'auto'}
          options={wireChoices.map((option) => ({ ...option, label: ui(option.label) }))}
          save={(wires) => updateFlow({ canvas: { ...flow.canvas, wires } })} />
        <p className="inspect-hint">{ui(wireHints[flow.canvas?.wires ?? 'auto'])}</p>
      </div>
    </InspectorSection>
    <InspectorSection title={ui('테마')}>
      <div className="inspect-label-row appearance-theme-current">
        <button type="button" className="inspect-reset" aria-label={ui('시스템 자동')} aria-pressed={automatic}
          onClick={() => !automatic && updateFlow(systemAppearance(flow))}>
          {automatic && <Icon name="check" size={12} />}<span>{ui('시스템 자동')}</span>
        </button>
        <span className="inspect-label">{automatic ? ui(theme.dark ? '어두운 배경' : '밝은 배경')
          : flow.canvas?.color ? ui('직접 지정한 배경색') : themeLabel(theme)}</span>
      </div>
      {!automatic && <p className="inspect-hint">{ui('시스템 자동을 선택하면 테마와 배경색을 초기화합니다.')}</p>}
      {(Object.keys(themeGroups) as Theme['group'][]).map((group) => <details className="inspect-theme-group" key={group} open={theme.group === group}>
        <summary><span>{ui(themeGroups[group])}</span><Icon name="chevronRight" className="inspect-disclosure" /></summary>
        <div className="inspect-theme-grid">
          {THEMES.filter((item) => item.group === group).map((item) =>
            <button type="button" key={item.id} className="inspect-theme-card" title={item.source}
              aria-label={ui('{0} 테마', themeLabel(item))} aria-pressed={flow.theme === item.id} onClick={() => updateFlow({ theme: item.id })}>
              <ThemePreview theme={item} />
              <span className="inspect-theme-name"><span>{themeLabel(item)}</span>{flow.theme === item.id && <Icon name="check" />}</span>
            </button>)}
        </div>
      </details>)}
    </InspectorSection>
    <InspectorSection title={ui('선 유형')}>
      {types.map((type) => <EdgeTypeEditor key={type.id} theme={theme} type={type}
        update={(patch) => updateFlow({ edge_types: types.map((item) => item.id === type.id ? { ...item, ...patch } : item) })}
        remove={() => edit(deleteEdgeTypeOps(doc, type.id))} />)}
      <button type="button" className="inspect-action appearance-action" onClick={() => {
        updateFlow({ edge_types: [...types, { id: newId('t'), name: ui('새 선 유형'), description: '', style: {}, exec: true }] });
      }}><Icon name="plus" /><span>{ui('선 유형 추가')}</span></button>
    </InspectorSection>
    <InspectorSection title={ui('견본 라이브러리')}>
      {styles.length === 0 && <p className="inspect-hint">{ui('노드나 선의 모양을 견본으로 저장할 수 있습니다.')}</p>}
      {styles.map((swatch) => <div className="inspect-library-row" key={swatch.id}>
        <SwatchPreview swatch={swatch} theme={theme} />
        <EditableField bare label={ui(swatch.target === 'node' ? '노드 견본 이름' : '선 견본 이름')} value={swatch.name}
          save={(name) => updateSwatch(swatch.id, { name })} />
        <button type="button" className="icon-button" aria-label={ui('{0} 견본 고정', swatch.name)} aria-pressed={Boolean(swatch.pinned)}
          onClick={() => updateSwatch(swatch.id, { pinned: !swatch.pinned })}><Icon name="pin" /></button>
        <button type="button" className="icon-button inspect-remove" aria-label={ui('{0} 견본 삭제', swatch.name)}
          onClick={() => updateFlow({ styles: flow.styles?.filter(({ id }) => id !== swatch.id) ?? [] })}><Icon name="trash" /></button>
      </div>)}
    </InspectorSection>
  </>;
}
