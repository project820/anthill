import { tr } from '@aflow/core';
import { requestLocale } from './language.ts';

// Schema paths and user-defined keys are opaque. Localize only our own field names.
const fieldLabels = new Set([
  '가상 세션', '대상', '대화 대상', '메시지', '모델', '보드', '생각', '시작 조건', '알림 구독', '알림 구독 키',
  '연산', '요청 본문', '원본', '질문', '질문 ID', '질문 내용', '질문 노드 ID', '질문 선택지', '참조', '항목',
]);
const invalidField = (format: string, name: string) => {
  const locale = requestLocale();
  return new ApiError(400, tr(locale, format, fieldLabels.has(name) ? tr(locale, name) : name));
};

export class ApiError extends Error {
  constructor(readonly status: number, message: string, readonly details: Record<string, unknown> = {}, options?: ErrorOptions) {
    super(message, options);
  }
}

export class BoardDataError extends ApiError {
  constructor() { super(409, '보드 데이터가 손상되어 열 수 없습니다.'); }
}

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function object(value: unknown, name: string): Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw invalidField('{0}은(는) JSON 객체여야 합니다.', name);
  }
  return value as Record<string, unknown>;
}

export function text(value: unknown, name: string): string {
  if (typeof value !== 'string' || !value.trim()) throw invalidField('{0}은(는) 비어 있지 않은 문자열이어야 합니다.', name);
  return value;
}

export function optionalText(value: unknown, name: string): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'string') throw invalidField('{0}은(는) 문자열이어야 합니다.', name);
  return value;
}

export function integer(value: unknown, name: string): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value)) {
    throw invalidField('{0}은(는) 정수여야 합니다.', name);
  }
  return value;
}
