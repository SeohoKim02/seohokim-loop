const messages = {
  PROVIDER_NOT_FOUND: '등록된 Provider를 찾을 수 없습니다.',
  CONFIG_MISSING: 'Provider 설정이 없습니다. main process의 base URL과 model 설정을 확인해주세요.',
  API_KEY_MISSING: 'API Key가 없습니다. main process의 환경 변수를 확인해주세요.',
  INVALID_BASE_URL: 'Base URL이 올바르지 않습니다. HTTPS 또는 로컬 HTTP API 주소를 확인해주세요.',
  NETWORK_ERROR: 'Provider에 연결하지 못했습니다. 네트워크와 서버 주소를 확인해주세요.',
  TIMEOUT: 'Provider 응답 대기 시간이 초과되었습니다.',
  CANCELLED: '작업이 중지되었습니다.',
  HTTP_ERROR: 'Provider가 HTTP 오류를 반환했습니다. 인증·모델·사용 한도를 확인해주세요.',
  RESPONSE_PARSE_ERROR: 'Provider 응답을 읽을 수 없습니다. 지원하는 텍스트 응답인지 확인해주세요.',
  EXECUTION_FAILED: 'Provider 작업 실행에 실패했습니다.',
  FALLBACK_UNAVAILABLE: '다른 사용 가능한 AI가 없어 작업을 완료하지 못했습니다.',
  CHECK_UNSUPPORTED: '이 Provider는 외부 연결 확인을 지원하지 않습니다.',
  INVALID_REQUEST: 'Provider 요청 형식 또는 크기가 올바르지 않습니다.',
  BUSY: 'Provider가 작업 중입니다. 완료 후 다시 시도해주세요.',
  IPC_UNAVAILABLE: '데스크톱 Provider 연결을 사용할 수 없습니다. 앱을 다시 시작해주세요.',
  IPC_FORBIDDEN: '허용되지 않은 화면에서 보낸 요청입니다.',
  ENCRYPTION_UNAVAILABLE: '안전한 API 키 저장을 사용할 수 없습니다.',
  ENCRYPTION_FAILED: 'API 키 암호화에 실패했습니다.',
  DECRYPTION_FAILED: '저장된 API 키를 복호화하지 못했습니다.',
  STORAGE_READ_FAILED: '저장된 연결을 읽지 못했습니다.',
  STORAGE_CORRUPT: '저장된 연결 정보가 손상되었습니다.',
  STORAGE_WRITE_FAILED: '연결 정보를 저장하지 못했습니다.',
  STORAGE_REMOVE_FAILED: '연결 정보를 제거하지 못했습니다.',
  CONFIG_INVALID: '서버 주소와 모델 설정을 확인해주세요.',
  KEY_REQUIRED: '새 연결에는 API 키가 필요합니다.',
  CONFIG_BUSY: '작업 또는 연결 확인이 끝난 뒤 설정을 변경해주세요.',
} as const;

export type ProviderErrorCode = keyof typeof messages;
export interface ProviderFailure {
  code: ProviderErrorCode;
  message: string;
  httpStatus?: number;
}

// Only application-owned text can cross the main/renderer boundary.
export class ProviderError extends Error {
  readonly code: ProviderErrorCode;
  readonly httpStatus?: number;

  constructor(code: ProviderErrorCode, httpStatus?: number) {
    const status = Number.isInteger(httpStatus) && httpStatus! >= 100 && httpStatus! <= 599
      ? httpStatus : undefined;
    super(`[${code}] ${messages[code]}${status ? ` (HTTP ${status})` : ''}`);
    this.name = 'ProviderError';
    this.code = code;
    this.httpStatus = status;
  }
}

export function toProviderFailure(cause: unknown): ProviderFailure {
  const safe = cause instanceof ProviderError && Object.hasOwn(messages, cause.code)
    ? new ProviderError(cause.code, cause.httpStatus) : new ProviderError('EXECUTION_FAILED');
  return { code: safe.code, message: safe.message, ...(safe.httpStatus ? { httpStatus: safe.httpStatus } : {}) };
}
