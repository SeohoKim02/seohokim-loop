# SeohoKim Loop

자신의 AI들을 연결해 하나의 요청을 함께 완성하도록 돕는 Windows 데스크톱 앱입니다.

## v0.1 범위

- Electron + React + TypeScript + Vite 기반의 밝은 데스크톱 화면
- 자연어 요청 입력, 빈 입력 방지, Auto Mode Loop 생성
- Mock Planner가 만든 다섯 예시 단계의 순차 실행과 상태 표시
- 단계별 담당 AI·결과 확인, 최종 결과 및 실패 상태 표시
- UI와 분리된 Loop 모델, 실행 서비스, Planner·Provider 계약

**실제 AI Provider는 아직 연결되지 않았습니다.** 모든 결과는 Mock AI의 예시이며 실제 조사·분석을 수행하지 않습니다. 단계당 750ms, 한 Loop는 약 4초입니다. 현재 화면에는 마지막 Loop 하나만 보관하며 앱을 닫거나 새로고침하면 사라집니다. Manual Mode는 타입만 정의했고 UI와 실행은 Auto Mode만 지원합니다.

## 실행

Windows에서 **Node.js 24 LTS**와 npm을 사용합니다. PowerShell 스크립트 실행 정책을 변경할 필요 없이 `npm.cmd`를 사용할 수 있습니다.

```powershell
cd C:\Projects\seohokim-loop
npm.cmd ci
npm.cmd run dev
```

개발 명령은 로컬 Vite 서버(`127.0.0.1:5173`)와 실제 Electron 창을 함께 실행합니다. 렌더러 변경은 즉시 반영됩니다. Electron 메인 코드 변경 시 명령을 재시작하세요. 창을 닫으면 개발 서버도 종료됩니다. 별도 백엔드 서버는 없습니다.

빌드된 파일로 데스크톱 앱 실행:

```powershell
npm.cmd start
```

`start`는 타입 검사·빌드 후 Electron을 실행하며, Vite 서버 없이 로컬 빌드 파일을 엽니다. 설치형 EXE 패키징은 이번 범위에 포함하지 않았습니다.

## 검증

```powershell
npm.cmd run typecheck
npm.cmd run build
npm.cmd test
npm.cmd run test:desktop
```

개발 모드의 동일한 흐름도 검사하려면, 실행 중인 개발 서버를 닫은 후 `node scripts/smoke.mjs --dev`를 실행합니다.

- `test`: Node 기본 테스트 러너로 빈 요청, 초기 상태, 계획 생성·교체, 순차 상태 전이, 완료 결과, Provider 실패, 중복 실행 방지를 검증합니다. 지연 함수를 주입하므로 실제 타이머를 기다리지 않습니다.
- `test:desktop`: 빌드 후 `playwright-core`로 **실제 Electron 창**을 열고 입력 → 시작 → 단계 진행 → 완료를 확인합니다. 빈 입력, 새 Loop, 최소 창 크기·긴 텍스트, 렌더러 오류도 검사합니다. 별도 브라우저 다운로드나 E2E 프레임워크 설정은 필요 없습니다. GUI 사용 가능한 Windows 세션이 필요합니다.
- 실행 캡처와 검증 기록은 Git에서 제외한 `artifacts/`에 저장됩니다.

## 구조

```text
electron/main.cts              Windows 창과 렌더러 격리 설정
src/App.tsx, src/ui/           입력·진행·결과 화면, React 상태 연결
src/domain/loop.ts            Loop·Step 모델과 초기 생성 검증
src/application/loop-service.ts  Planner 계약, 생성과 순차 실행·실패 처리
src/application/mock-planner.ts  현재 데모의 예시 계획
src/providers/ai-provider.ts  AIProvider 실행 계약
src/providers/mock-provider.ts  지연 주입이 가능한 Mock AI
tests/loop.test.ts           실행 코어 테스트
scripts/                    데스크톱 실행 및 스모크 검증
```

실행 서비스는 주입받은 Planner의 단계 목록과 Provider를 사용합니다. 단계 이름·개수는 서비스에 고정되어 있지 않습니다. 이전 단계 결과는 다음 Provider 요청에 전달하며, 마지막 단계의 output을 최종 결과로 사용합니다. 실패 시 나머지 단계는 대기로 남고 실행은 종료됩니다. 자동 재시도는 없으며 `retryCount`는 0입니다.

현재 Mock 코어는 렌더러에서 실행됩니다. 향후 API·공식 CLI·공식 인증·로컬 모델 등 지원되는 방식의 Provider를 추가할 때는 자격 증명과 실제 호출을 Electron 메인 계층에 두고 제한된 preload/IPC 계약으로 연결해야 합니다. 현재 Node integration은 꺼져 있고 context isolation과 sandbox는 켜져 있습니다. 사용하지 않는 IPC와 키 관리 기능은 미리 만들지 않았습니다.

## 다음 단계

Provider 하나를 공식 API로 연결하는 작은 실행 경계부터 구현합니다. 그 이후 필요에 따라 연결 상태, 요청별 Planner, Loop 기록을 확장할 수 있습니다.
