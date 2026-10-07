import type { ProviderConnection } from '../providers/provider-registry.ts';

export interface ConnectionStatus {
  state: 'ready' | 'needs_configuration' | 'unavailable';
  label: string;
  detail: string;
}

// Presentation only: the main process's configured flag remains the source of truth.
// A complete configuration does not prove that the remote server or key works.
export function connectionStatus(connection: ProviderConnection): ConnectionStatus {
  if (connection.configured) {
    return {
      state: 'ready',
      label: connection.type === 'mock' ? '사용 가능' : '설정 완료',
      detail: connection.type === 'mock'
        ? '인터넷 연결 없이 작업 흐름을 체험할 수 있습니다.'
        : 'Loop에서 선택할 수 있습니다. 설정 완료는 실제 연결 성공을 뜻하지 않습니다.',
    };
  }

  switch (connection.unavailableReason) {
    case 'CONFIG_MISSING':
      return { state: 'needs_configuration', label: '설정 필요', detail: 'AI 연결 설정이 필요합니다.' };
    case 'API_KEY_MISSING':
      return { state: 'needs_configuration', label: '설정 필요', detail: 'API 키 설정이 필요합니다.' };
    case 'INVALID_BASE_URL':
      return { state: 'needs_configuration', label: '설정 필요', detail: '서버 주소 설정을 확인해주세요.' };
    default:
      return { state: 'unavailable', label: '사용할 수 없음', detail: '연결 설정을 확인한 뒤 앱을 다시 시작해주세요.' };
  }
}
