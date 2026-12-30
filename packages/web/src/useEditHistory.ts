import { useLayoutEffect, useReducer, useState } from 'react';
import type { FlowDoc } from '@aflow/core';
import { createEditHistory, type HistoryEdit } from './editHistory.ts';

export function useEditHistory(doc: FlowDoc | undefined, edit: HistoryEdit) {
  const [, redraw] = useReducer((version: number) => version + 1, 0);
  const [history] = useState(() => createEditHistory(redraw));

  useLayoutEffect(() => {
    history.observe(doc, edit);
  }, [history, doc, edit]);

  return {
    apply: history.apply,
    undo: history.undo,
    redo: history.redo,
    latest: history.latest,
    ...history.status(),
  };
}
