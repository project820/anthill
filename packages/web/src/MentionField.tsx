import { ui } from './i18n.ts';
import React, {
  useCallback, useId, useLayoutEffect, useRef, useState,
  type ChangeEvent, type FocusEvent, type KeyboardEvent, type SyntheticEvent, type TextareaHTMLAttributes,
} from 'react';
import { createPortal } from 'react-dom';
import type { RoomState } from '@aflow/core';
import {
  findMention, insertMentionTrigger, mentionKeyAction, mentionOnlyStatus, mentionOptions, placeMentionPopup, replaceMention,
  trackMentionBoundaries, type MentionBoundary, type MentionInput, type MentionMode,
} from './mentions.ts';

type MentionFieldProps = Pick<TextareaHTMLAttributes<HTMLTextAreaElement>, 'id' | 'aria-describedby' | 'aria-invalid'> & {
  room?: RoomState;
  mode?: MentionMode;
  value: string;
  boundaries?: readonly MentionBoundary[];
  onChange: (value: string, boundaries: readonly MentionBoundary[]) => void;
  label: string;
  placeholder: string;
  rows?: number;
  autoFocus?: boolean;
  disabled?: boolean;
  onSubmit?: () => void;
  submitOnEnter?: boolean;
  onCompositionChange?: (composing: boolean) => void;
};

type Editable = HTMLInputElement | HTMLTextAreaElement;
type Selection = { start: number; end: number; dismissed?: boolean; browse?: boolean };
type CaretEdit = { value: string; caret: number };

function inputSnapshot(el: Editable): MentionInput {
  return { value: el.value, start: el.selectionStart ?? el.value.length, end: el.selectionEnd ?? el.value.length };
}

export function MentionField({
  room, mode = 'body', value, onChange, label, placeholder, rows = 3, autoFocus, boundaries, disabled, onSubmit,
  submitOnEnter = rows === 1, onCompositionChange, 'aria-describedby': describedBy, ...attributes
}: MentionFieldProps) {
  const input = useRef<Editable>(null);
  const setInput = useCallback((el: Editable | null) => { input.current = el; }, []);
  const assignee = mode === 'assignee';
  const field = useRef<HTMLDivElement>(null);
  const popup = useRef<HTMLUListElement>(null);
  const pendingCaret = useRef<(CaretEdit & { dismissed: boolean }) | null>(null);
  const beforeInput = useRef<MentionInput | null>(null);
  const initialized = useRef(false);
  const composing = useRef(false);
  const listId = useId();
  const [selection, setSelection] = useState<Selection>();
  const [isComposing, setIsComposing] = useState(false);
  const [highlight, setHighlight] = useState<{ matchKey: string; id: string }>();
  const [placement, setPlacement] = useState<ReturnType<typeof placeMentionPopup>>();

  const match = !disabled && !isComposing && selection && !selection.dismissed
    ? selection.browse
      ? { start: 0, end: value.length, query: '' }
      : findMention(value, selection.start, selection.end, boundaries)
    : undefined;
  const options = match ? mentionOptions(room, match.query, mode) : [];
  const matchKey = match ? JSON.stringify([match.start, match.end, match.query]) : '';
  const activeIndex = highlight?.matchKey === matchKey
    ? Math.max(0, options.findIndex(option => option.id === highlight.id)) : 0;
  const hasMatch = Boolean(match);
  const showPopup = hasMatch && placement !== undefined && placement.maxHeight > 0;

  function readSelection(el: Editable, edited = false) {
    const { start, end } = inputSnapshot(el);
    setSelection(previous => !edited && previous?.start === start && previous.end === end ? previous : { start, end });
  }

  function dismiss() {
    setSelection(previous => previous && !previous.dismissed ? { ...previous, dismissed: true } : previous);
    setHighlight(undefined);
  }

  function restoreCaret(caret: number, dismissed: boolean) {
    const el = input.current;
    if (!el) return;
    el.focus({ preventScroll: true });
    el.setSelectionRange(caret, caret);
    setSelection({ start: caret, end: caret, dismissed });
    setHighlight(undefined);
  }

  function updateDraft(before: MentionInput, edit: CaretEdit, chosenStart?: number) {
    const next=trackMentionBoundaries(before,edit.value,edit.caret,boundaries);
    onChange(edit.value,chosenStart===undefined?next:next.filter(item=>item.start!==chosenStart));
  }

  function editAtCaret(edit: CaretEdit, before: MentionBoundary, dismissed = false) {
    if (edit.value === value) {
      restoreCaret(edit.caret, dismissed);
      return;
    }
    pendingCaret.current = { ...edit, dismissed };
    updateDraft({ value, ...before }, edit, dismissed ? before.start : undefined);
  }

  useLayoutEffect(() => {
    const el = input.current;
    if (!el) return;
    // Capture the selection before native typing, paste or IME changes the value.
    const capture = () => { beforeInput.current = inputSnapshot(el); };
    el.addEventListener('beforeinput', capture);
    return () => el.removeEventListener('beforeinput', capture);
  }, [mode]);

  useLayoutEffect(() => {
    if (initialized.current) return;
    initialized.current = true;
    if (disabled) return;
    const end = value.length;
    if (autoFocus) restoreCaret(end, false);
  });

  useLayoutEffect(() => {
    const next = pendingCaret.current;
    if (!next || next.value !== value) return;
    pendingCaret.current = null;
    restoreCaret(next.caret, next.dismissed);
  }, [value]);

  useLayoutEffect(() => {
    if (!hasMatch) return;
    function reposition(event?: Event) {
      if (event?.target instanceof Node && popup.current?.contains(event.target)) return;
      const rect = input.current?.getBoundingClientRect();
      const { clientWidth, clientHeight } = document.documentElement;
      setPlacement(rect && rect.bottom > 0 && rect.top < clientHeight
        ? placeMentionPopup(rect, clientWidth, clientHeight) : undefined);
    }
    function outside(event: PointerEvent) {
      if (!(event.target instanceof Node) || field.current?.contains(event.target) || popup.current?.contains(event.target)) return;
      dismiss();
    }
    reposition();
    const observer = new ResizeObserver(() => reposition());
    if (input.current) observer.observe(input.current);
    window.addEventListener('resize', reposition);
    document.addEventListener('scroll', reposition, true);
    document.addEventListener('pointerdown', outside, true);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', reposition);
      document.removeEventListener('scroll', reposition, true);
      document.removeEventListener('pointerdown', outside, true);
    };
  }, [hasMatch]);

  const activeId = showPopup && options.length ? `${listId}-${activeIndex}` : undefined;
  useLayoutEffect(() => {
    const list = popup.current;
    const active = activeId && document.getElementById(activeId);
    if (!list || !active) return;
    const listRect = list.getBoundingClientRect();
    const itemRect = active.getBoundingClientRect();
    if (itemRect.top < listRect.top) list.scrollTop -= listRect.top - itemRect.top;
    else if (itemRect.bottom > listRect.bottom) list.scrollTop += itemRect.bottom - listRect.bottom;
  }, [activeId, matchKey]);

  function openAtCaret() {
    const el = input.current;
    if (!el || composing.current) return;
    const { start, end } = inputSnapshot(el);
    if (assignee) {
      el.focus({ preventScroll: true });
      setSelection({ start, end, browse: true });
      setHighlight(undefined);
      return;
    }
    const existing = findMention(value, start, end, boundaries);
    if (existing) restoreCaret(start, false);
    else editAtCaret(insertMentionTrigger(value, start, end), { start, end });
  }

  function choose(name: string) {
    if (match) editAtCaret(replaceMention(value, match, name, mode), match, true);
  }

  function handleKeyDown(event: KeyboardEvent<Editable>) {
    if (event.defaultPrevented) return;
    const pickingAssignee = assignee && event.key === 'Enter' && (hasMatch || event.repeat);
    const action = mentionKeyAction({
      key: event.key, altKey: event.altKey, ctrlKey: event.ctrlKey, metaKey: event.metaKey,
      shiftKey: event.shiftKey, repeat: event.repeat, keyCode: event.nativeEvent.keyCode,
      isComposing: composing.current || event.nativeEvent.isComposing,
    }, showPopup ? options.length ? 'results' : 'empty' : 'closed', onSubmit && !disabled ? submitOnEnter : undefined)
      ?? (pickingAssignee ? 'consume' : undefined);
    if (!action) {
      if (event.key === 'Tab') dismiss();
      return;
    }
    event.stopPropagation();
    if (action === 'composition') return;
    event.preventDefault();

    if (action === 'dismiss') dismiss();
    if (action === 'next' || action === 'previous') {
      const step = action === 'next' ? 1 : -1;
      const next = (activeIndex + step + options.length) % options.length;
      setHighlight({ matchKey, id: options[next].id });
    }
    if (action === 'select') choose(options[activeIndex].name);
    if (action === 'submit') {
      dismiss();
      onSubmit?.();
    }
  }

  const status = mentionOnlyStatus(room);
  const statusId = showPopup && status ? listId + '-status' : undefined;
  const fieldProps = {
    ...attributes, ref: setInput, 'aria-label': label, value, placeholder, disabled,
    'aria-autocomplete': 'list' as const,
    'aria-controls': showPopup ? listId : undefined,
    'aria-activedescendant': activeId,
    'aria-describedby': [describedBy, statusId].filter(Boolean).join(' ') || undefined,
    onFocus: (event: FocusEvent<Editable>) => readSelection(event.currentTarget),
    onBlur: (event: FocusEvent<Editable>) => { if (event.relatedTarget) dismiss(); },
    onSelect: (event: SyntheticEvent<Editable>) => readSelection(event.currentTarget),
    onChange: (event: ChangeEvent<Editable>) => {
      const { value: next, start: caret } = inputSnapshot(event.currentTarget);
      const before = beforeInput.current ?? { value, start: selection?.start ?? caret, end: selection?.end ?? caret };
      beforeInput.current = null;
      readSelection(event.currentTarget, true);
      setHighlight(undefined);
      updateDraft(before, { value: next, caret });
    },
    onCompositionStart: () => {
      composing.current = true;
      setIsComposing(true);
      onCompositionChange?.(true);
    },
    onCompositionEnd: (event: SyntheticEvent<Editable>) => {
      composing.current = false;
      setIsComposing(false);
      readSelection(event.currentTarget, true);
      onCompositionChange?.(false);
    },
    onKeyDown: handleKeyDown,
  };

  return <div className="mention-field" ref={field}>
    {assignee
      ? <input {...fieldProps} type="text" role="combobox" aria-expanded={showPopup} />
      : <textarea {...fieldProps} rows={rows} />}
    <button className="mention-trigger" type="button" disabled={disabled}
      aria-label={ui(assignee ? '담당 후보 열기' : '멘션 추가')}
      aria-haspopup="listbox" aria-expanded={showPopup} aria-controls={showPopup ? listId : undefined}
      onMouseDown={event => event.preventDefault()} onClick={openAtCaret}><span aria-hidden="true">@</span></button>
    {showPopup && createPortal(<ul ref={popup} id={listId} className="mention-popup" data-mention-popup=""
      role="listbox" aria-label={ui(assignee ? '담당 후보' : '멘션 후보')} aria-describedby={statusId} style={placement}>
      {status && <li role="presentation" className="mention-status" id={statusId}>{status}</li>}
      {options.map((option, index) => <li key={option.id} id={`${listId}-${index}`} role="option"
        aria-selected={index === activeIndex} onMouseDown={event => event.preventDefault()}
        onClick={() => choose(option.name)}>
        <span>@{option.name}</span>
        <small>{option.kind === 'agent' ? 'AI' : ui(option.kind === 'any-agent' ? '모든 에이전트' : option.self ? '사용자 · 나' : '사용자')}</small>
      </li>)}
      {!options.length && <li role="presentation" className="mention-empty"><span role="status">{ui('일치하는 멘션이 없습니다.')}</span></li>}
    </ul>, document.body)}
  </div>;
}
