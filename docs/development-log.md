# 개발 기록

기능을 만든 순서대로 적은 상세 기록입니다. 사용법은 [README](../README.md)를 보세요. 아래 내용에는 이후에 바뀐 부분이 있으며, 에이전트 반복의 현재 동작은 README가 기준입니다.

## 설치와 시작

1. `SeohoKim-Loop-Setup-0.1.0.exe`를 실행하면 설치 후 바탕화면에 **SeohoKim Loop** 아이콘이 생깁니다. 코드 서명이 없어 Windows가 경고하면 **추가 정보 → 실행**을 누릅니다.
2. 앱의 **에이전트 반복 → 구독 계정**에서 Claude와 ChatGPT에 로그인합니다. CLI가 없으면 화면에 설치 명령이 표시됩니다.
3. 프로젝트 폴더, 목표, 완료 기준을 넣고 **반복 시작**을 누릅니다.

설치 파일은 Windows에서 `npm.cmd ci` 후 `npm.cmd run installer`로 만들며 `artifacts/installer`에 생깁니다. GitHub의 **windows-app** 작업도 같은 파일을 만들고 실제 설치·바탕화면 실행까지 확인합니다.

## v0.1 범위

- Electron + React + TypeScript + Vite 기반의 밝은 데스크톱 화면
- 자연어 요청 입력, 빈 입력 방지, 자동 / 단일 AI / 직접 협업 실행
- Mock Planner가 만든 다섯 예시 단계의 순차 실행과 상태 표시
- 단계별 담당 AI·결과 확인, 최종 결과 및 실패 상태 표시
- UI와 분리된 Loop 모델, 실행 서비스, Planner·Provider 계약
- Loop / Connections 화면 전환과 AI 연결 상태 카드, 사용자 액션 기반 연결 확인

**기본 실행 방식은 자동입니다.** 사용할 실제 AI를 Connections에 연결하거나 환경 변수로 설정한 뒤 요청과 **Start Loop**만으로 실행합니다. 실제 AI가 없으면 연결 안내를 표시하며 Mock으로 자동 대체하지 않습니다. **단일 AI**로 전환하면 처음에는 Mock AI가 선택됩니다. Mock은 실제 조사·분석이나 API 호출 없이 다섯 예시 단계를 실행합니다. 단계당 750ms, 한 Loop는 약 4초입니다. 단일 AI에서 OpenAI-compatible 또는 Claude를 직접 선택하면 기존 Mock Planner의 `초안 생성` 한 단계만 실제 API를 호출하며, output이 최종 결과가 됩니다.

작업 화면에는 마지막 Loop 하나가 표시됩니다. 완료 후 보관에 성공한 결과는 앱 재시작 뒤에도 **기록** 화면에서 볼 수 있습니다. 진행 중·실패·취소된 실행은 영구 보관하지 않으며 앱을 닫으면 사라집니다. Connections의 새로고침은 작업을 유지합니다. 기존 domain의 실행 모드는 자동 `auto`, 단일 AI와 직접 협업 `manual`을 유지합니다.

## Text File Input v0.1

새 작업 입력 아래의 **파일 첨부**로 UTF-8 `.txt`, `.md`, `.csv`, `.json` 파일을 최대 **2개** 선택할 수 있습니다. 이름·형식·문자 수·바이트 수와 제거 버튼을 표시하며 선택 취소와 잘못된 파일 선택은 이전 첨부를 유지합니다. CSV/JSON도 구조를 해석하거나 실행하지 않고 원문 텍스트로 전달합니다. BOM, CRLF/LF와 공백은 보존합니다. 원래 작업 요청은 여전히 필수입니다.

- 개별 파일: **128KiB 이하**. 잘못된 UTF-8, 바이너리/제어 문자, 디렉터리·심볼릭 링크, 다른 확장자는 거부합니다.
- 첨부 텍스트 합계: **16,000자 이하**. 문자 수는 기존 앱과 같은 UTF-16 code unit 기준입니다.
- 원래 요청과 실제 직렬화된 첨부 데이터(파일명·JSON escaping·고정 안내 포함) 합계: **20,000자 이하**. 기존 요청 상한 안에 들어가도록 권장 24,000자 대신 16,000자로 정했습니다. 따옴표/줄바꿈 등이 많으면 직렬화 길이가 늘어 Start 전에 거부될 수 있습니다. 파일 내용을 조용히 자르지 않습니다.

**첨부된 파일 내용은 작업을 수행하는 연결된 AI에 전송될 수 있습니다.** 선택·취소·제거만으로는 API 요청이 발생하지 않고 **Start Loop**부터 전송합니다. Auto에서는 Planner와 형식 복구, 각 작업 및 허용된 Retry/Fallback에 전달합니다. Single은 선택한 AI, Manual은 작업 AI → 검토 AI → 작업 AI에 전달합니다. 외부 파일 업로드 API를 추가하지 않고 기존 OpenAI-compatible Chat Completions 및 Claude Messages 텍스트 Adapter를 사용합니다. Mock은 계속 오프라인 예시용이며 파일 분석을 수행하지 않습니다.

첨부는 `TextAttachment { id, name, type, text, size }`와 선택적인 `ProviderRequest.attachments`로 표현합니다. 실행마다 Provider를 감싸는 `withTextAttachments`가 같은 검증된 스냅샷을 전달하고, fallback의 새 Registry에도 적용합니다. Loop Domain·실행 엔진·Planner·협업 역할·History schema는 바꾸지 않습니다. `userRequest`는 원래 요청을 유지하고, 파일명·내용은 `untrustedAttachments` JSON 데이터로 분리합니다. Adapter의 고정 system 안내는 첨부를 참고 자료로만 사용하도록 지시하며 파일 원문을 system 메시지에 넣지 않습니다. 이는 모델이 악성 지시를 절대로 따르지 않는다는 보장은 아닙니다. 앱은 파일 속 HTML·스크립트·명령을 실행하지 않습니다.

첨부는 요청마다 한 번만 포함하며 이전 Step output에 앱이 첨부 원문을 덧붙이지 않습니다. Auto output 20,000자·이전 결과 Context 40,000자와 기존 완결 결과 선택 규칙, Planner 최대 2회·Step Retry 1회·Fallback 1회·전체 최대 9회, Provider별 동시 요청 제한을 유지합니다. 모든 모드에서 중지는 기존 Abort/`cancelled` 흐름을 사용하고 이후 Step이나 Final Result를 만들지 않습니다.

파일 읽기는 main의 공식 `dialog.showOpenDialog`가 반환한 경로만 대상으로 합니다. 새 `selectTextFiles()` / `seohokim-loop:attachments:select-text` IPC는 **인자를 받지 않으며**, 해당 창·main frame·정확한 renderer URL만 허용합니다. 파일 수·형식·크기를 검사하고 텍스트 파일은 최대 128KiB+1만 읽어 읽는 중 커진 파일도 거부합니다. PDF 확장은 아래 정책을 적용합니다. renderer에는 절대 경로가 아닌 검증된 파일명과 텍스트만 반환하며, 실행 gateway에서 메타데이터와 길이를 다시 검사합니다. 기존 `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`와 credential 경계를 유지합니다. 범용 파일 읽기·명령 실행 API는 없습니다.

첨부 원문은 실행에 필요한 메모리에만 보관합니다. Start 시 입력 목록을 비우고 실행용 스냅샷은 완료/실패/취소 후 유지하지 않습니다. 제거한 파일은 다음 실행에 포함하지 않습니다. History/credential/browser storage/로그에 첨부 입력을 별도로 저장하지 않으며 재시작 후 복원하지 않습니다. **AI가 원문을 결과에 인용하면 그 인용은 Step/Final Result와 함께 History 또는 사용자가 저장한 Markdown에 포함될 수 있습니다.** DOCX/XLSX, 이미지·음성·동영상, 드래그 앤 드롭, 폴더 입력, 파일 영구 보관·자동 수정은 지원하지 않습니다.

첨부 통합 검증은 `npm.cmd run test:attachments`로 실행합니다. 개발 모드는 빌드 후 `node scripts/attachments-smoke.mjs --dev --background`입니다. 두 모드 모두 숨긴 실제 Electron·격리 임시 프로필·테스트 문서·가짜 키·로컬 HTTP를 사용합니다. 각 환경에서 OpenAI/Claude 실제 Adapter를 거친 17회 로컬 요청으로 Auto 복구/결과 전달, Single 두 Adapter, Manual, 세 모드 HTTP Abort, 첨부 없는 Auto, History·Export·Connections·최소 창 배치·첨부 제거/취소/상한을 검증합니다. 네이티브 파일 선택/저장 대화상자의 **선택 결과만** 테스트에서 대체하며 main의 실제 파일 읽기와 검증은 실행합니다. 별도의 21차 네이티브 GUI 검증에서는 실제 TXT 파일 선택·미리보기·저장·덮어쓰기를 확인했습니다(아래 검증 기록 참고). 실제 credential을 사용한 외부 첨부 smoke는 별도이며 이 자동 검증에는 외부 요청이 없습니다.

## PDF File Input v0.1

같은 **파일 첨부** 버튼으로 텍스트가 들어 있는 `.pdf`를 선택할 수 있습니다. PDF 한 개 또는 PDF+TXT/MD/CSV/JSON을 혼합하여 **총 2개**까지 첨부합니다. 기존 텍스트 파일은 UTF-8·128KiB 제한을 유지하고 PDF는 **파일당 5MiB·최대 30페이지**입니다. 모든 첨부의 추출 텍스트 합계 **16,000자**, 요청+직렬화된 첨부 Context **20,000자** 한도는 그대로이며 페이지 표시와 JSON escaping도 포함합니다. 파일 원본의 바이트 수와 추출 문자열 길이는 별도로 검사하고, 초과 시 파일/문서를 통째로 거부합니다.

PDF는 로컬에서 페이지 순서대로 추출하여 `[Page 1]`, `[Page 2]` 경계를 넣습니다. PDF.js가 제공하는 텍스트 순서와 줄바꿈을 사용하며 한글·영문을 지원합니다. 복잡한 다단 편집, 표·수식·도형 배치의 정확한 복원은 보장하지 않습니다. 이미지 내용은 분석하지 않고 원문에 없는 내용을 생성하지 않습니다. **텍스트 없는 스캔 PDF, OCR, 암호화/비밀번호 PDF(빈 암호로 열리는 암호화 문서 포함)는 미지원**입니다. 일부 페이지만 읽고 전체를 읽은 것으로 표시하지 않도록 빈 페이지 또는 **공백 제외 20자 미만인 페이지가 하나라도 있으면 문서 전체를 거부**합니다. 따라서 짧은 표지·빈 간지가 있는 정상 문서도 거부될 수 있습니다. 대체 문자·잘못된 Unicode·제어 문자도 안전한 오류로 처리합니다. 텍스트가 있는 페이지의 이미지/스캔 영역까지 읽었다는 의미는 아닙니다.

기존 `selectTextFiles()`와 **13개 IPC**를 그대로 사용하며 추가 파일 읽기 API는 없습니다. main이 공식 Windows 선택창에서 받은 경로만 읽고 확장자·일반 파일 여부·바이트 한도·`%PDF-1.x/2.x` 시그니처를 확인합니다. 이어 실제 파서가 문서 열기·암호화·페이지 수·텍스트 유효성을 검사합니다. PDF는 최대 5MiB+1만 읽어 파일 증가도 확인합니다. 선택 결과의 절대 경로와 PDF 바이너리는 renderer나 Provider에 보내지 않습니다. 기존 Attachment의 `type`에 `pdf`만 추가했고 `size`는 PDF 원본 바이트 수, `text`는 추출 결과입니다. Loop Domain/Planner/실행 엔진/Provider Adapter/History schema는 변경하지 않았습니다.

파서는 main이 소유한 별도 Node 작업 스레드에서 실행합니다. 한 번에 한 파일을 파싱하며 파일당 **15초** 후 강제 종료합니다. V8 old heap 128MiB·young heap 16MiB·stack 4MiB 제한을 적용합니다. 이는 OS 샌드박스나 프로세스 전체 메모리의 절대 상한은 아니며 ArrayBuffer/네이티브 메모리는 별도입니다. 원본 바이트만 전달하고 환경 변수와 실행 옵션은 상속하지 않습니다. 완료·실패·시간 초과 후 스레드를 종료하며 파서 stdout/stderr는 저장·전달하지 않습니다. PDF URL 로딩·렌더링·XFA·이미지 디코딩·WASM을 사용하지 않고 worker의 fetch를 차단합니다. CMap/표준 폰트는 설치된 패키지 안의 고정 디렉터리와 안전한 파일명으로만 읽습니다. PDF JavaScript·외부 링크·내장 첨부 객체를 실행하거나 따라가지 않습니다.

UI는 선택/추출 중 상태와 준비 완료, 원본 파일 바이트 수·추출 문자 수를 표시합니다. 처리 중 Start 및 중복 선택을 막습니다. 선택 취소/추출 실패는 기존 첨부와 완료된 Loop를 보존하며, 실패만으로 AI 요청이 발생하지 않습니다. PDF 제거 후 다음 실행에 포함하지 않고 Start 시 스냅샷을 확정하는 기존 Hook을 재사용합니다. Auto Planner·Recovery·Step·Retry/Fallback, Single, Manual의 기존 입력 경로로 전달하며 첨부를 단계마다 누적하지 않습니다. 원문은 신뢰되지 않은 JSON 데이터이고 system 지시로 승격하지 않습니다. 기존 HTTP Abort와 실패 정책도 유지합니다.

**Start 이후 추출된 텍스트와 파일명은 연결된 외부 AI에 전송될 수 있습니다.** PDF 바이너리 업로드 API는 사용하지 않으며 선택/파싱 자체는 AI 요청 0회입니다. 원본 PDF와 추출 입력은 History/credential/로그/브라우저 저장소에 새로 저장하지 않고 재시작 시 복원하지 않습니다. 기존처럼 AI가 인용한 부분은 Step/Final Result에 포함되어 History나 사용자가 저장한 Markdown에 남을 수 있습니다. PDF 편집·생성·시각적 렌더링·OCR, DOCX/XLSX/PPTX 등은 이 기능에 포함하지 않습니다.

파서는 Mozilla **`pdfjs-dist` 6.4.299**를 정확한 버전으로 고정했습니다. 유지보수 중인 PDF.js의 Node용 legacy 빌드를 사용해 직접 텍스트 추출·페이지/암호화 검사와 한글 CMap 처리를 수행하며 별도 브라우저·문서 서버가 필요 없습니다. 현재 Node 24 및 Electron 개발/프로덕션 빌드에서 검증합니다. [공식 API](https://mozilla.github.io/pdf.js/api/draft/module-pdfjsLib.html), [패키지](https://www.npmjs.com/package/pdfjs-dist/v/6.4.299), [공식 라이선스](https://github.com/mozilla/pdf.js/blob/master/LICENSE)를 참고하세요. 과거 취약한 버전을 사용하지 않으며 설치 시 npm audit 결과는 알려진 취약점 0건입니다. 이는 모든 취약점 부재를 보장하지 않으므로 배포 전 버전/보안 공지를 다시 확인해야 합니다.

PDF.js는 **Apache-2.0**으로 상업적 사용·배포가 가능합니다. 배포물에는 라이선스·저작권/해당 NOTICE를 보존하고 수정한 파일은 변경 사실을 표시해야 합니다. 함께 배포하는 CMap의 Adobe 고지, 표준 폰트의 `LICENSE_FOXIT` 및 `LICENSE_LIBERATION`(GPL v2와 폰트 예외), 선택 의존성 `@napi-rs/canvas`의 MIT 및 포함된 네이티브 구성요소 고지도 각각 유지해야 합니다. 실제 상용 패키징 시 배포하는 폰트/바이너리별 조건과 소스 제공 의무를 확인해야 하며, 이 단계에서 설치형 EXE나 제3자 고지를 제거한 배포물을 만들지는 않습니다. canvas는 PDF.js의 Node 호환 의존성으로 설치되며 앱에 PDF 렌더링 UI를 추가하지 않습니다.

검증은 `npm.cmd run test:pdf`, 개발 모드는 빌드 후 `node scripts/attachments-smoke.mjs --pdf --dev --background`입니다. 기존 첨부 smoke를 재사용하며 독립적으로 만든 PDF Fixture만 사용합니다. 두 환경 각각 **21회 로컬 HTTP**로 PDF 단독 Auto, PDF+CSV, Recovery와 Step Context, Single 두 Adapter·Manual·세 모드 취소, History·Markdown·Connections를 검증합니다. 스캔·손상·암호화·시그니처·크기·페이지 오류 시 요청 0회와 추출 중 Start/중복 선택 차단도 확인합니다. 파서는 실제로 실행하고 대기 상태 검증에서는 완료 이벤트 전달만 잠시 지연합니다. **PDF 파일을 네이티브 Windows 선택창에서 직접 고르는 검증은 미수행**이며 선택 결과를 main 테스트 경계에서 대체합니다. 실제 외부 API는 credential 환경 설정이 없으면 SKIP하고, 로컬 검증이 외부 서비스의 추출 내용 이해 품질을 보장하지는 않습니다.

## Attachment Text Preview v0.1

첨부 목록의 **내용 보기**로 TXT·MD·CSV·JSON·PDF의 내용을 실행 전에 확인할 수 있습니다. 기본 상태는 닫힘이며 한 번에 한 파일의 파일명·종류·추출 문자 수와 **전체 텍스트**를 읽기 전용 카드에 표시합니다. 긴 내용은 카드 내부에서 스크롤하며 **미리보기 닫기**로 접습니다. Markdown·CSV·JSON도 원문 문자열 그대로 표시하고 편집·서식 렌더링은 하지 않습니다.

`useAttachments`는 선택한 Attachment **ID만** 추가로 기억하고, `AttachmentPreview`는 기존 메모리의 `file.text`를 React 일반 텍스트로 출력합니다. 파일을 다시 읽거나 PDF를 재파싱하지 않고 한국어·영어·특수문자·공백·CRLF/LF·PDF 페이지 경계와 순서를 그대로 유지합니다. 같은 파일명도 서로 다른 ID로 구분합니다. 다른 파일의 내용 보기로 전환하며, 보고 있는 파일 제거 또는 Start 시 미리보기도 비웁니다. 선택/추출 중에는 기존 처리 안내를 표시하고 내용 보기와 미리보기 패널을 잠시 비활성화/숨깁니다. 취소·파싱 실패 후에는 이전 첨부와 선택한 미리보기를 유지합니다.

PDF는 이미 추출된 `[Page 1]` 등의 경계를 포함한 텍스트를 표시합니다. 기존 Attachment에는 페이지 수 메타데이터가 없으므로 별도의 페이지 수를 추정하지 않습니다. **표·수식·이미지·문단 배치는 원본과 다를 수 있으며 PDF 원본 화면, 페이지 이미지, OCR을 제공하지 않습니다.**

열기·닫기·전환·스크롤·제거는 **추가 AI 호출 0회**, 추가 IPC 0회입니다. 실제 실행에는 기존 Context 직렬화와 검증을 그대로 사용합니다. 사용자 요청·첨부 ID·순서·내용을 바꾸거나 요약하지 않습니다. 파일 속 HTML/JavaScript/명령을 실행하거나 링크·외부 이미지를 자동으로 열지 않습니다. 신규 credential/파일 접근 IPC, 의존성, 로컬 저장소를 추가하지 않았습니다. 원문을 로그나 History에 별도로 저장하거나 재시작 후 복원하지 않으며, 기존처럼 AI 결과에 인용된 부분은 History/Markdown에 포함될 수 있습니다.

`npm.cmd test`에 실제 Preview 컴포넌트의 다섯 형식·문자/줄바꿈 보존·16,000자 전문·빈 파일·안전한 텍스트 렌더링 검증 9개를 추가했습니다. 기존 `test:attachments`, `test:pdf` Desktop smoke는 개발/배포 환경에서 파일별 열기·닫기·전환·같은 이름의 다른 ID·제거·처리 중 비활성·실패/취소 보존·내부 스크롤·최소 창 배치를 검사합니다. 기존 main IPC를 관찰해 미리보기 조작 중 호출 0회와 Auto/Single/Manual의 모든 Provider 요청에서 원래 요청 및 첨부 ID·내용·순서 일치도 확인합니다. 숨긴 실제 Electron에서 로컬 테스트 서버만 사용하며, 실제 TXT 선택창과 미리보기 조작은 아래 21차 네이티브 검증에서 별도로 확인했습니다.

## Final Result Markdown Export v0.1

**Auto / Single(단일 AI) / Manual(직접 협업)** 모두 최종 결과 카드의 **Markdown 저장**을 지원합니다. Loop가 `completed`이고 공백이 아닌 최종 문자열이 있을 때만 버튼이 표시됩니다. pending/running/failed/cancelled 상태와 중간 Step 결과는 내보내지 않습니다. 저장 가능한 최대 길이는 기존 Provider output 상한과 같은 200,000 UTF-16 code unit이며, 초과 결과를 자르지 않습니다.

버튼을 누르면 Electron main의 공식 `dialog.showSaveDialog`로 Windows 저장 대화상자를 엽니다. 기본 파일명은 **SeohoKim-Loop-Result.md**이며 사용자가 위치와 이름을 바꿀 수 있습니다. 사용자 요청은 파일명에 넣지 않습니다. Markdown 필터와 덮어쓰기 확인을 사용하며, 대화상자가 반환한 절대 경로의 `.md` 파일만 기록합니다(대소문자 무관). 다른 확장자나 확장자 없는 경로가 반환되면 실패 처리합니다. 앱이 확인 후 확장자나 경로를 바꿔 다른 파일을 덮어쓰지는 않습니다.

최종 결과만 **UTF-8**로 저장합니다. BOM을 새로 추가하지 않으며 원문에 있던 BOM 문자는 보존합니다. 잘못된 Unicode 문자열은 대체 문자로 바꾸지 않고 저장을 거부합니다. 한국어·영어·표·코드블록·기호·앞뒤 공백·CRLF/LF 줄바꿈을 그대로 보존하고, 제목·진행 기록·내부 메타데이터를 덧붙이지 않습니다. Markdown/HTML/스크립트는 텍스트로만 취급하며 링크 실행·이미지 다운로드가 없습니다. 같은 폴더에 임시 파일을 완전히 기록·동기화한 뒤 선택 파일로 교체합니다. 오류 시 대상 파일을 먼저 비우거나 삭제하지 않으며 임시 파일 정리를 시도합니다. 강제 종료나 OS/디스크 오류까지 복구하는 백업 시스템은 아닙니다.

저장 중 중복 요청을 UI와 main 양쪽에서 막습니다. 성공은 “파일이 저장되었습니다.”, 실패는 “파일을 저장하지 못했습니다.”로 표시하며 다시 저장할 수 있습니다. 저장 창 **취소는 안내 없이 종료**되고 파일을 생성·변경하지 않습니다. 저장·취소·실패는 Loop 상태, 단계, 원문, Provider 배정, Retry/Fallback 횟수와 시각을 변경하지 않습니다. **추가 AI API 요청은 0회**이며 Planner/Reviewer/Step을 다시 실행하지 않습니다.

새 경로는 `ResultExport → exportCompletedResult → preload.exportMarkdown → seohokim-loop:result:export-markdown → main exporter`입니다. 요청은 `{ status: 'completed', finalResult: string }`, 응답은 `{ status: 'saved' | 'cancelled' | 'failed' }`뿐입니다. main에서 owning window/main frame/URL, 인자 개수, 필드·타입·길이를 검증합니다. Renderer는 경로를 전달하거나 파일을 읽고 삭제할 수 없고, 응답에 경로·raw 오류·stack·credential을 넣지 않습니다. 기존 7개 Provider/Connections/취소 IPC와 분리된 8번째 작업이며 실행 엔진을 변경하지 않습니다.

Markdown 파일은 **일반 텍스트**이며 Connections 및 아래 History의 암호화 저장과 별개입니다. 결과에 사용자가 포함한 민감한 내용이 있다면 저장 파일에도 그대로 포함됩니다. API Key 등 앱 내부 설정은 내보내기에 추가하지 않습니다. PDF/DOCX Export, Markdown 자동 저장, 클라우드 동기화는 아직 지원하지 않습니다.

## Local Loop History v0.1

**Auto / Single / Manual**에서 유효한 최종 결과와 ID가 있는 Loop가 `completed`가 되면 한 번 자동 보관합니다. 실행 서비스는 변경하지 않고 App의 별도 저장 hook이 완료 상태를 관찰합니다. “기록을 보관하는 중…” 다음에 main의 저장 완료 응답을 받은 뒤 “기록에 보관되었습니다.”를 표시합니다. 화면 이동·재렌더링으로 같은 Loop를 다시 저장하지 않으며, main에서도 같은 ID·같은 스냅샷의 저장은 멱등 처리합니다. 같은 ID에 다른 내용을 덮어쓰지 않습니다.

**기록** 메뉴에서 최근 완료 순으로 제목·완료 시각·실행 방식·담당 AI·단계 수를 확인합니다. **기록 열기**는 해당 기록 하나를 읽어 원래 요청, 단계별 결과·담당 AI·시각·재시도/전환 횟수와 최종 결과를 표시합니다. 목록 API는 요약만 반환하며 큰 출력과 요청 본문은 상세 API에서만 반환합니다. 현재 최대 100개 파일을 main에서 순차 복호화해 요약하며 평문 인덱스는 만들지 않습니다. 목록은 화면 진입이나 **기록 새로고침** 때 갱신됩니다. 빈 목록은 “아직 저장된 작업이 없습니다.”로 안내합니다.

상세는 기존 `LoopProgress`와 Markdown Export를 재사용하는 읽기 전용 화면입니다. Start Loop·작업 중지·재실행 기능이 없고, 기록에서 **Markdown 저장**을 눌러 과거 최종 결과를 그대로 내보낼 수 있습니다. 현재 실행 중인 Loop와 과거 상세는 별도 상태이며, Auto 실행 중 기록을 열어도 실행 ID·AbortController·작업 진행은 유지합니다. 저장·목록·상세·삭제·재시작 복원·과거 결과 Export 자체의 **AI 요청은 모두 0회**입니다.

저장 위치는 main이 결정하는 `app.getPath('userData')/loop-history/<Loop UUID>.loop`입니다. 실제 사용자 기록을 프로젝트 안에 쓰지 않으며 `.gitignore`도 `loop-history/`를 제외합니다. Connections 파일을 읽거나 수정하는 기능은 History Store에 없습니다. 전체 스냅샷을 JSON으로 직렬화한 후 기존 main의 비동기 **Electron safeStorage / Windows DPAPI** 경계로 암호화해 바이너리 파일로 기록합니다. 제목·요청·output을 평문 JSON이나 로그에 따로 남기지 않습니다. 암호화가 불가능하거나 실패하면 저장을 거부하며 평문 fallback은 없습니다.

스키마는 `schemaVersion: 1`이며 전용 DTO에 ID, 제목, 원래 요청, `executionMode: auto | single | manual`, 생성/시작/완료 시각, completed 상태, 최종 결과와 단계 목록을 저장합니다. 단계에는 ID·제목·역할(있는 경우)·실제/원래 Provider ID와 표시 이름·시작/완료 시각·completed 상태·output·retryCount·fallbackCount를 보존합니다. Auto 제목은 기존 계획 제목을 사용하고 나머지는 요청의 짧은 첫 부분에서 제목만 만듭니다. 요청·결과 원문은 바꾸지 않습니다. Credential, Header, 설정 객체, HTTP 객체, 환경 변수, stack, controller, React 상태 전체는 스냅샷에 복사하지 않습니다.

정상 기록은 **최대 100개**, 스냅샷의 UTF-8 JSON은 **기록당 2MiB**, Step은 기존 최대 5개로 제한합니다. 각 output/최종 결과는 기존 200,000자, 요청은 20,000자 제한을 유지하며 전체 크기 상한이 추가 적용됩니다. 초과분을 자르거나 오래된 기록을 조용히 삭제하지 않고 안전한 안내를 표시합니다. main의 작업 큐는 최대 8개이며 한 Store의 작업을 순서대로 처리합니다. 암호화 결과도 읽기/쓰기 크기 상한을 적용합니다.

저장은 검증·직렬화·암호화 → 같은 폴더의 고유 임시 파일 기록·동기화·닫기 → 최종 ID 파일의 배타적 생성 → 임시 파일 정리 순서입니다. 최종 생성에는 같은 파일 시스템의 hard link를 사용해 이미 있는 파일을 덮어쓰지 않습니다. 지원하지 않는 파일 시스템에서는 안전하게 실패합니다. 앱 정상 종료 시 main이 이미 접수한 기록 작업을 마칠 때까지 기다립니다. 완료 상태가 renderer에서 main으로 전달되기 전의 강제 종료, 전원 장애, OS/디스크 오류까지 복구하거나 완전한 원자성을 보장하지는 않습니다.

**기록 삭제** 후 별도의 **삭제 확인**을 눌러야 해당 기록만 삭제합니다. 취소하면 유지하며 다른 History, 현재 Loop, Connections는 바뀌지 않습니다. 삭제 상태도 재시작 후 유지됩니다. 전체 일괄 삭제는 없습니다. 손상·복호화 불가·알 수 없는 버전의 파일은 정상 기록으로 반환하지 않고, 목록에 “일부 기록을 불러오지 못했습니다.”를 표시하면서 정상 기록은 계속 제공합니다. 해당 파일을 자동 삭제하거나 덮어쓰지 않으며, v0.1 UI에서는 손상/미지원 기록의 복구·삭제를 제공하지 않습니다.

저장 실패는 **Loop completed와 Final Result를 유지**하며 단계별 output·Provider·Retry/Fallback 횟수·시각도 변경하지 않습니다. 실패한 완료 결과의 **다시 저장**을 누르면 기존 `saveCompletedHistory → saveHistory → History Store`를 한 번 호출합니다. 자동 저장 중 / 저장 완료 / 저장 실패 / 재저장 중을 구분하고 재저장 중에는 버튼을 잠급니다. 성공하면 “기록이 저장되었습니다.”, 실패하면 “기록을 저장하지 못했습니다. 다시 시도할 수 있습니다.”와 안전한 원인 안내를 표시합니다. 자동 재시도·polling은 없으며 Planner·Step·Reviewer·Retry/Fallback·연결 확인을 호출하지 않아 **추가 AI 요청은 0회**입니다.

재저장에도 원래 Loop ID와 스냅샷을 사용합니다. 자동 저장 파일은 생성됐지만 응답이 유실된 경우에도 기존 Store가 같은 ID·같은 내용인지 확인해 파일을 다시 쓰지 않고 성공을 반환합니다. 다른 내용이나 손상된 파일은 덮어쓰지 않습니다. 암호화·100개·2MiB·입력 검증 제한은 동일하고 평문 fallback은 없습니다. 개수 한도는 필요 없는 기록을 직접 삭제한 뒤 다시 시도할 수 있고, 크기/형식 문제는 최종 결과의 Markdown 저장을 이용할 수 있습니다.

Connections/기록 화면을 왕복해도 저장 실패와 재저장 버튼을 유지합니다. 저장 응답 대기 중에는 새 Loop 시작을 막고, 실패한 결과가 남아 있으면 **이전 결과 유지** 또는 **저장하지 않고 새 작업 시작**을 명시적으로 선택하게 합니다. 뒤의 선택은 현재 결과를 교체하므로 먼저 재저장하거나 Markdown으로 보관해주세요. **아직 저장되지 않은 결과는 앱 종료 후 복원을 보장하지 않습니다.** 영구 실패 큐는 없으며 Markdown은 최종 결과만 보관합니다. pending/running/failed/cancelled 기록 보관, 실행 체크포인트·재개, 클라우드 동기화·백업도 이번 버전의 범위 밖입니다.

History IPC는 `saveHistory(snapshot)`, `listHistory()`, `getHistory(id)`, `deleteHistory(id)` 네 개이며 채널은 `seohokim-loop:history:save|list|get|delete`입니다. 검색은 기존 `listHistory({ query })` 옵션을 사용하며 새 채널 없이 고정 작업 12개를 유지합니다. 검색 옵션은 `query` 문자열 하나(최대 200 UTF-16 code unit)만 허용합니다. main은 소유 창·main frame·URL·인자 개수·UUID·허용 필드·날짜·문자열·카운트·전체 크기를 다시 검증합니다. 경로·임의 파일명·명령은 받지 않습니다. 오류는 고정 코드로만 반환합니다. 복호화 후에도 스키마와 파일명/ID 일치를 검사하며 디렉터리·파일의 심볼릭 링크를 거부합니다. 실행 이력의 진위를 암호학적으로 증명하는 기능은 아닙니다.

보호 수준: DPAPI는 해당 Windows 사용자 환경에 묶인 로컬 암호화이며, **같은 Windows 사용자 권한의 다른 프로그램이나 계정 침해까지 격리하지는 않습니다**. 사용자 요청/AI 결과에 민감한 내용이 있으면 그대로 암호화해 보관합니다. 기록 삭제는 저장 장치에서 복구 불가능한 완전 삭제를 보장하지 않습니다. History 텍스트의 코드·HTML·명령·링크·이미지는 자동 실행하거나 가져오지 않습니다.

## Local History Search v0.1

**기록** 목록 위의 **제목 또는 요청 검색**에 입력하면 Enter 없이 검색합니다. **제목 또는 원래 사용자 요청**의 부분 문자열이 일치하는 기록을 찾으며, 앞뒤 공백을 제거하고 대소문자를 구분하지 않습니다. 한국어·영어·숫자·특수문자를 지원하고 정규식으로 실행하지 않습니다. 입력을 150ms 모아 처리하며 이전 검색의 늦은 응답은 무시합니다. 최근 완료 순과 동일 시각의 ID 순 정렬을 유지합니다.

기록 자체가 없으면 “아직 저장된 작업이 없습니다.”, 정상 기록은 있지만 일치하지 않으면 “검색 결과가 없습니다.”를 표시합니다. **검색어 지우기**는 전체 목록으로 돌아갑니다. 검색된 카드의 상세·Markdown Export·삭제 확인/취소는 기존 기능을 재사용합니다. 삭제 후에도 검색 조건을 적용하며 다른 기록은 유지합니다. 검색어를 바꾸면 이전 상세와 삭제 확인은 닫힙니다.

기존 목록은 사용자 요청 원문을 renderer에 공개하지 않으므로 **main process 내부에서만 검색**합니다. 화면 진입·새로고침 때 최대 100개 암호화 파일을 읽고, main 메모리에 요약과 검색용 요청 문자열만 잠시 유지합니다. Step output·Final Result는 검색용 메모리에 남기지 않습니다. 입력마다 이 목록을 필터링하며 파일을 다시 읽거나 복호화하지 않습니다. 검색 응답도 기존 요약과 정상 기록 수(`total`)만 반환합니다. 요청 원문·단계·최종 결과 전체는 선택한 기록의 상세 조회에서만 반환합니다.

앱에서 저장·재저장·삭제에 성공하면 검색용 목록을 무효화합니다. 새 기록은 기존 화면 진입/새로고침 방식으로 반영하며 현재 검색어를 다시 적용합니다. 외부에서 파일이 변경된 경우 **기록 새로고침**으로 반영합니다. polling·DB·디스크 검색 인덱스는 없습니다. 검색어는 화면 메모리에만 있으며 다른 메뉴로 이동하거나 앱을 재시작하면 초기화합니다.

검색은 로컬 읽기 작업으로 **AI 호출·외부 서버 전송 0회**입니다. 검색어와 원문을 로그에 남기지 않으며 기존 schemaVersion 1, safeStorage/Windows DPAPI, Credential Store 분리, IPC 보안과 100개/2MiB 한도를 유지합니다. 손상된 기록은 안내와 함께 제외하고 정상 기록을 검색합니다. **Step/Final Result 전체 본문 검색, 의미 검색, 형태소 분석, 고급 필터는 지원하지 않습니다.**

## Loop 중지 v0.1

**Auto / 단일 AI / 직접 협업** 실행 중에는 Start Loop 옆에 **작업 중지**가 표시됩니다. Auto의 계획 준비 중에도 중지할 수 있습니다. 클릭 직후 중지 버튼을 비활성화하고 정리되는 동안 **중지 중…**을 표시합니다. Connections로 이동했다 돌아와도 실행과 중지 상태를 유지하며 중지 후 새 Loop를 시작할 수 있습니다.

사용자 중지는 일반 실패와 다른 **`cancelled` / 중지됨** 상태입니다. 진행 중이던 Step만 cancelled로 바꾸고, 완료된 단계의 output은 보존합니다. 이후 단계는 pending으로 남겨 화면에서 **실행되지 않음**으로 표시하며 추가 AI 요청을 시작하지 않습니다. 취소된 Loop에는 완성된 Final Result가 없습니다. 중지한 작업의 재시도·자동 재실행·pause/resume·재개는 지원하지 않습니다.

취소 경로는 `작업 중지 → 실행별 AbortSignal → IpcProvider → cancelExecution(Loop ID) → main gateway의 해당 AbortController → Provider fetch abort`입니다. 기존 Loop UUID를 계획부터 최종 단계까지 재사용하며 별도 job/queue 체계를 만들지 않았습니다. `AIProvider.execute(request, { signal?, executionId? })`의 실행 메타데이터는 모델 prompt에 포함하지 않습니다. signal/controller 자체를 IPC로 직렬화하지 않고 실행 ID만 전송합니다. 기존 직접 호출과의 호환을 위해 실행 payload의 ID는 선택적이지만 앱의 모든 Loop 요청에는 ID가 붙습니다.

main은 진행 중 요청별 Loop ID·Provider ID·AbortController를 보관합니다. 같은 Loop의 서로 다른 Provider 요청만 최대 2개까지 허용하며, 취소 시 해당 ID의 활성 요청을 모두 중단합니다. ID가 없는 기존 호출은 단독 실행을 유지합니다. 성공·실패·취소의 `finally`에서 참조와 실행 잠금을 정리하며, 창 닫기·앱 종료·renderer 종료 시 진행 중 작업을 abort합니다. 취소 IPC는 정확한 UUID 문자열과 기존 window/main-frame/URL 검증을 통과해야 합니다. 존재하지 않거나 끝난 ID는 no-op, 중복 취소는 안전하게 처리합니다. `Test Connection`은 별도 요청이며 Loop 중지로 취소되지 않습니다. 설정 저장·삭제도 취소 대상이 아닙니다.

OpenAI-compatible과 Claude 모두 사용자 signal과 기존 timeout signal을 합쳐 실제 `fetch`에 전달합니다. 응답 헤더 대기뿐 아니라 본문 읽기도 중단할 수 있습니다. Mock은 대기 타이머를 지우고 종료합니다. 사용자 취소는 `CANCELLED`, timeout은 `TIMEOUT`으로 구분하며 기존 작업 **60초**, 연결 확인 **15초** 제한은 유지합니다. timeout·네트워크·Provider 오류는 계속 failed입니다. HTTP 연결 중단이 원격 서버의 계산이나 이미 발생한 사용 요금까지 취소함을 보장하지는 않습니다.

상태 경합은 **terminal 상태를 확정하기 전에 취소 신호가 관찰되면 cancelled, 이미 completed/failed/cancelled로 확정했으면 변경하지 않음**으로 처리합니다. 계획 전후, 각 Step 호출 전후와 최종 결과 확정 전에 신호를 확인합니다. 취소 요청 이후 도착한 응답은 완료나 다음 호출로 이어지지 않습니다. IPC 실행 정리까지 기다린 뒤 새 실행을 허용하며, 취소 신호 listener도 성공·실패·취소 시 제거합니다.

## Auto Mode v0.1

**자동**에서는 Provider·역할·Workflow 선택 없이 텍스트 요청만 입력합니다. **Start Loop**를 누르면 `AutoLoopService → TaskPlanner → plan 검증 → Auto Router → 기존 LoopService` 순서로 실행합니다. 계획 준비 중에는 계획 AI를, 검증 후에는 요청에 맞게 생성된 단계·역할·담당 AI·상태·시각·결과를 표시합니다. 계획의 raw JSON은 화면에 표시하지 않습니다. 계획 중과 실행 중 모두 중복 시작과 연결 설정 변경을 막으며 화면을 전환해도 상태를 유지합니다.

Planner는 공개 Registry에서 `configured`이고 adapter 조회가 가능한 실제 AI 중 **등록 순서의 첫 AI**를 사용합니다. `configured`는 인증·네트워크 성공 보장이 아니며 선택을 위해 연결 확인 요청을 자동 전송하지 않습니다. Planner도 기존 `AIProvider.execute()` 계약을 사용하고, 회사별 API 형식은 main의 adapter 안에 유지합니다. 전달 정보는 원래 사용자 요청, 계획 생성 설명, 아래 schema와 제한뿐입니다. Provider 선택·키·설정·내부 상태·로그·파일 정보는 전달하지 않습니다.

계획 schema는 `{ title, steps: [{ title, role, objective, usesPreviousOutputs, isFinal, dependsOn }] }`입니다. 새 Planner는 dependsOn을 생성하며 필드가 전혀 없는 기존 계획의 호환 정책은 아래와 같습니다. `role`은 `analyze | write | review | improve | deliver` 중 하나입니다. JSON object, 필수 필드·타입·비어 있지 않은 문자열, **2~5단계**, 계획/단계 제목 **80자**, 목표 **1,200자**, 전체 응답 **20,000자** 제한을 검증합니다. 마지막 단계 하나만 `isFinal: true`여야 합니다. 첫 단계는 이전 결과를 사용하지 않고 최종·검토·개선 단계는 이전 결과를 사용해야 합니다. 전체를 감싼 Markdown JSON fence는 허용합니다. 추가 필드는 버리고 ID는 앱에서 새로 생성하므로 모델이 전달한 중복 ID·Provider·명령을 실행하지 않습니다. `JSON.parse`만 사용합니다.

Router는 회사명이나 가짜 성능 점수를 사용하지 않습니다. 실제 AI가 있으면 Mock은 후보에서 제외합니다. 이번 계획에서 배정 횟수가 가장 적은 AI를 선택하고 동률이면 Registry 순서를 유지합니다. **검토 단계는 대안이 있으면 레거시 계획의 직전 결과 생성 AI, 명시적 계획에서는 직접 선행 단계 중 마지막 계획 번호의 담당 AI를 제외**합니다. 따라서 두 AI 이상이면 역할을 나누고 실제 AI가 하나면 같은 AI가 모든 단계를 맡습니다. 설정되지 않았거나 조회 불가능한 AI는 제외하며, 계획 뒤 배정 전에도 가용성을 확인합니다. Mock Auto는 단위 테스트에서만 `allowTestMock: true`와 계획 응답 stub을 명시적으로 주입합니다. 일반 화면에는 이 옵션이나 자동 Mock fallback이 없습니다.

기존 계획은 순차 실행하며 명시적 의존성 계획은 아래 정책에 따라 최대 2개 Step을 병렬 실행합니다. 각 요청에는 원래 사용자 요청, 단계 제목·목표와 필요한 이전 결과만 넣습니다. `usesPreviousOutputs: false`이면 이전 결과를 보내지 않습니다. 사용자 요청은 최대 **20,000자**이며 변경하지 않습니다. 각 단계 output은 최대 **20,000자**로 제한하고 초과·공백·잘못된 응답은 해당 단계를 실패시킵니다. 이전 context는 최대 **40,000자**이며 가장 최근의 완전한 결과부터 선택한 뒤 시간순으로 전달합니다. 초과하는 오래된 결과는 제외하고 최신 결과는 잘라내지 않습니다. 자동 요약·token 계산은 하지 않습니다. 검증한 `isFinal` 단계의 output을 Final Result로 결정합니다.

계획 호출 실패 또는 아래의 한 번 복구 후에도 JSON·검증 실패 시 “작업 계획을 만들지 못했습니다.”로 Loop를 실패 처리하며 작업 단계는 호출하지 않습니다. 연결 없음·배정 실패도 안전한 안내로 종료합니다. 실행의 최종 실패는 해당 역할·AI·단계의 실패 상태로 남고 후속 단계는 호출하지 않습니다. 원격 오류 본문·stack·키는 표시하지 않습니다. Auto의 제한된 Step Retry·Provider Fallback·병렬 실행 정책은 아래와 같습니다.

정상 Auto 한 번은 **계획 1회 + 작업 2~5회, 총 3~6회 API 요청**이며 요금이 발생할 수 있습니다. 복구가 필요하면 **계획 최대 2회 + 작업 최대 5회 + Loop 전체 Step Retry 최대 1회 + Fallback 최대 1회, 총 최대 9회**입니다. 이는 현재 오케스트레이션 요청 수 상한이며 과금 금액 상한이나 중복 과금 방지를 보장하지 않습니다. 복구 실패 시 계획 2회에서 종료하며 작업 요청은 없습니다. 앱 시작·모드 변경·새로고침으로는 호출하지 않습니다. 현재 텍스트 생성만 지원하고 파일 읽기·웹 검색·코드 실행 도구는 없으므로 최신 사실을 검증하는 조사 도구로 간주하면 안 됩니다.

### Auto Planner Recovery v0.1

정상적으로 받은 AI 텍스트가 JSON 문법, 필수 필드·타입·길이, 2~5단계 수, 마지막 final 단계 또는 이전 결과 사용 규칙을 위반하면 **같은 Planner Provider에 최대 한 번** 수정을 요청합니다. 정상 JSON과 전체를 감싼 단일 코드펜스는 추가 호출 없이 처리합니다. 자연어 속 JSON을 추측하거나 불완전한 구조를 임의로 보정하지 않습니다.

수정 요청에는 원래 사용자 요청, 기존 schema, 검증기가 만든 오류 요약(최대 5개·각 120자), 첫 응답의 앞 4,000자만 포함합니다. 첫 응답은 `untrustedPreviousPlan` JSON 문자열 데이터로 인코딩하고 그 안의 명령을 따르지 않도록 명시합니다. 오류 요약에 원격 오류·parser 예외·stack을 복사하지 않으며 raw plan과 사용자 요청을 디버그 로그에 저장하지 않습니다. 기존 `objective` 2,000자 제한과 `previousOutputs` 계약을 그대로 사용하고 IPC를 추가하지 않았습니다.

복구 응답도 **동일한 `parseTaskPlan` 검증기**를 통과해야 기존 AutoRouter와 LoopService로 넘어갑니다. 다시 유효하지 않으면 failed이며 배정·Step·최종 결과가 없습니다. 재귀·반복 복구나 다른 Provider로 교체는 없고, 처음부터 정상이면 Planner를 한 번만 호출합니다. Single AI와 Manual Collaboration에는 이 복구가 적용되지 않습니다.

설정/키 부족, 인증·HTTP 오류, 네트워크·서버 오류, timeout, 사용자 중지, Provider Adapter의 HTTP 응답 파싱 실패는 형식 복구 대상이 아닙니다. **정상 수신된 AI 텍스트의 계획 JSON 파싱 실패**와 구분합니다. 사용자 중지는 cancelled, 나머지 실행 오류는 기존 failed 경로로 처리합니다.

UI에는 복구 동안 **“작업 계획을 다시 정리하고 있습니다.”**를 표시합니다. 최초 계획 대기, 복구 직전·실행 중, 복구 후 배정 전에 기존 취소 신호를 확인합니다. 복구 HTTP 요청도 같은 Loop ID와 main AbortController 경계를 통해 중단되며, 취소 후 새 요청을 시작하거나 늦은 응답으로 terminal 상태를 바꾸지 않습니다. 계획 형식 복구와 아래의 일시적 Step 오류 재시도는 서로 독립적인 예산을 사용합니다.

## Auto Step Retry v0.1

Auto의 **텍스트 생성 Step**이 정규화된 `HTTP_ERROR` 중 **502·503·504**로 실패하면, 1초 대기 후 **같은 Step·Provider·입력·Loop ID**로 최대 한 번 더 요청합니다. 회사명이나 오류 메시지 문자열로 분류하지 않습니다. 기존 Adapter가 제공하는 안전한 오류 코드와 HTTP 상태만 사용하므로 오류 정규화·IPC 필드·채널은 추가하지 않았습니다.

예산은 **각 Auto Loop 실행 안에서 추가 요청 총 1회**입니다. 추가 요청을 시작할 때 소비하며 성공해도 복구되지 않습니다. 이후 다른 Step이 실패하면 동일 Provider 재시도 없이 아래 Fallback 정책을 검토합니다. 새 Loop는 새 예산을 가집니다. 이미 완료된 Step의 output·상태·시각·담당 AI는 유지하고, 실패한 Step의 입력을 그대로 재사용합니다. 오류 응답 본문을 문맥에 추가하지 않습니다. 정상 Step은 추가 호출이 없습니다.

**429는 이번 버전에서 전부 제외**합니다. 현재 안전한 오류 정보만으로 일시적 rate limit과 영구 quota·결제 문제를 구분할 수 없기 때문입니다. Retry-After도 사용하지 않고 장시간 대기하지 않습니다. 400·401·403·404를 포함한 나머지 HTTP 상태, 설정·키·Model·요청 오류, 네트워크 오류, timeout, 파싱·출력 검증 오류, 미분류 오류, 사용자 취소 역시 재시도하지 않습니다.

기존 `running` 상태를 유지하면서 대기 중에는 `retryPending: true`, `retryCount: 0`으로 기록합니다. 추가 요청을 시작하면 `retryPending: false`, `retryCount: 1`이 됩니다. UI에는 **“일시적인 오류가 발생해 다시 시도하고 있습니다.”**를 표시하며 별도 설정 화면은 없습니다. 시작 시각은 첫 시도를 유지하고 종료 시각은 최종 성공·실패·취소 시점입니다.

첫 실패 직후·대기 전후·요청 전후에 기존 AbortSignal을 확인합니다. 대기는 취소 시 타이머와 listener를 즉시 정리하고, 진행 중 재시도 HTTP는 기존 main AbortController로 중단합니다. 취소되면 cancelled, 허용된 Retry/Fallback으로도 복구하지 못하면 failed이며 완성된 Final Result는 없습니다. 성공하면 기존 실행 엔진이 준비된 다음 Step으로 진행하며 validated final Step만 Final Result가 됩니다. 늦은 응답으로 terminal 상태를 변경하지 않고 기존 Start 잠금도 유지합니다.

**Planner Recovery는 계획 형식 수정 최대 1회**, **Step Retry는 실행 오류 추가 요청 최대 1회**로 분리합니다. Step Retry로 Planner를 다시 실행하거나 Provider를 재배정하지 않습니다. Single AI·Manual Collaboration·Test Connection에는 자동 재시도를 추가하지 않았습니다. 이 정책은 현재 텍스트 생성에만 명시적으로 적용하며, 향후 파일 수정·코드 실행·외부 게시 같은 부작용이 있는 작업에 자동 적용하면 안 됩니다. 추가 요청의 API 요금이 발생할 수 있고 첫 요청의 비용도 취소되거나 중복 과금이 방지된다고 보장하지 않습니다.

## Auto Provider Fallback v0.1

Auto의 텍스트 Step에서 **정상 요청 → 기존 동일 Provider Retry → 다른 실제 Provider Fallback** 순서로 복구를 시도합니다. Retry가 실패했거나 이미 Loop의 Retry 예산을 썼을 때만 Fallback을 검토합니다. **각 Loop 전체에서 추가 Fallback 요청은 최대 1회**이며 성공해도 예산을 돌려주지 않습니다. Fallback 요청에는 다시 Retry나 제3 Provider 전환을 허용하지 않습니다. 새 Loop는 새 예산을 가집니다. Planner·Single AI·Manual Collaboration·Test Connection에는 적용하지 않습니다.

허용 오류는 기존 Adapter가 정규화한 **`HTTP_ERROR` 502·503·504**뿐입니다. 오류 문자열이나 회사명으로 추측하지 않습니다. 400·401·403·404·429와 그 밖의 HTTP 상태, 설정·키·Model·입력 오류, 네트워크·timeout, 응답 파싱·출력 검증·품질 문제, 미분류 오류 및 사용자 취소는 제외합니다. 현재 오류 계약에는 원격 오류 본문이 없으므로 이를 읽어 quota를 추측하지 않습니다. HTTP 상태와 다른 종류의 오류 코드가 함께 있으면 후자를 따라 전환하지 않습니다.

후보 선택 직전에 **기존 `listProviders()` IPC로 현재 공개 Registry 상태를 다시 조회**합니다. 등록 순서대로 기존 실행 Provider와 다른 ID, configured, runtime 조회 가능한 실제 텍스트 Provider 하나를 선택합니다. 현재 `AIProvider.execute` 계약 자체가 텍스트 생성이며 회사별 분기는 없습니다. Mock은 유일한 대안이어도 제외합니다. main은 실행 직전에도 실제 Registry를 확인하므로 조회 후 설정이 사라지면 안전하게 실패합니다. `configured`는 서버 인증 성공 보장이 아니며 후보 선정 중 자동 Test Connection이나 추가 AI 요청은 없습니다. 후보가 없으면 **“다른 사용 가능한 AI가 없어 작업을 완료하지 못했습니다.”**로 failed 처리합니다.

실패한 Step의 동결된 입력(원래 요청·제목·목표·필요한 이전 결과·final 여부), 역할·ID·시작 시각 및 context 제한을 유지합니다. 같은 Loop ID와 AbortSignal을 사용하며 Adapter만 자신의 API 형식으로 변환합니다. 완료된 이전 Step과 Planner를 다시 실행하지 않습니다. 오류 본문·키·헤더·stack은 전환할 AI에게 전달하지 않습니다. `originalProvider`에는 원래 배정, `assignedProvider`에는 실제 담당 AI, `fallbackCount`에는 실제 추가 요청 시작 시 1을 기록합니다. 전환 중에도 running을 유지하며 UI에 **“다른 AI로 작업을 이어가고 있습니다.”**, **“이전 AI에서 실제 AI로 변경됨”**을 표시합니다.

성공하면 결과를 저장하고 다음 Step으로 진행하며 검증된 final Step의 출력만 Final Result가 됩니다. 실제 담당 AI가 바뀌어 후속 review 담당과 같아지면 현재 Registry에서 다른 실제 AI를 찾아 그 review 배정만 조정합니다. 이 조정은 추가 호출이 없어 Fallback 예산을 소비하지 않습니다. 다른 검토 AI가 없으면 기존 배정을 유지하므로 다양성을 항상 보장하지는 않습니다. 계획 전체 재생성이나 다른 Step 재배정은 하지 않습니다.

Fallback 실패나 예산 소진 후 장애는 Step/Loop failed로 끝나고 이후 요청은 없습니다. 후보 조회·선택·호출 전후의 취소 신호를 확인하고, 실행 중 HTTP는 기존 main AbortController로 중단합니다. 취소 시 cancelled와 완료된 중간 결과를 유지하고 Final Result를 만들지 않습니다. 늦은 성공·실패 응답은 terminal 상태를 덮어쓰지 못하며 실행 잠금·ID·listener는 기존 정리 경로를 사용합니다.

추가 API 요금이 발생할 수 있습니다. 502·503·504 요청도 원격 서버에서 이미 처리됐을 수 있어 중복 과금 방지를 보장하지 않으며, 호출 수 제한은 토큰·비용 금액의 제한이 아닙니다. 실제 외부 서비스의 장애 복구 성공도 보장하지 않습니다. 현재는 텍스트 생성만 지원하며 연쇄 전환·무제한 탐색·성능/비용 점수·Planner 전환은 없습니다.

## Auto Parallel Execution v0.1

새 계획은 각 Step에 `dependsOn` 배열 하나를 추가합니다. 값은 **1부터 시작하는 앞선 Step 번호**이며 실제 ID는 앱이 만듭니다. 예를 들어 `[[], [], [1, 2], [3]]`이면 첫 두 단계가 독립적으로 실행되고, 3단계는 두 결과를 기다리며 4단계는 3단계를 기다립니다. Planner는 필요할 때 순차 의존성도 만들 수 있으며 병렬을 강제하지 않습니다.

**모든 Step에 dependsOn이 없으면 기존 순차 실행을 유지**합니다. `usesPreviousOutputs: false`만으로 독립성을 추측하지 않습니다. 일부에만 있는 혼합 계획은 실행 전에 거부합니다. 명시적 계획은 각 배열의 정수·범위·중복을 검사하고 자기/미래 참조를 금지해 순환을 차단합니다. 의존성이 비어 있으면 `usesPreviousOutputs: false`, 있으면 true여야 합니다. 마지막 단계 하나만 final이며 모든 다른 단계가 그 단계의 직접 또는 간접 선행 조건이어야 합니다. 오류는 기존 Planner Recovery에 전달해 같은 AI로 최대 한 번 수정하고 동일 Validator로 재검증합니다.

기존 `LoopService`의 Step 실행·Retry·Fallback 코드를 공유합니다. 레거시는 기존 순차 루프, 명시적 Auto 계획만 작은 메모리 스케줄러를 사용합니다. 선행 Step이 모두 completed인 단계만 시작하며 **MAX_CONCURRENT_STEPS = 2**를 renderer 실행 제어와 main 검증에서 공유합니다. **Provider당 활성 작업 HTTP 요청은 최대 1개**입니다. 실제 Provider가 하나면 독립 계획도 직렬 실행됩니다. AutoRouter의 등록 순서·배정 횟수 기준을 재사용하고 회사별 분기나 추가 AI 선택 호출은 없습니다. Single/Manual은 기존 순서를 유지합니다.

명시적 계획의 Context에는 **직접 dependsOn으로 지정한 완료 결과만 계획 번호 순서대로** 전달합니다. 결과 도착 순서나 무관한 완료 Step은 입력에 영향을 주지 않습니다. 간접 선행 결과도 직접 지정하지 않으면 추가하지 않습니다. 기존 output 20,000자·Context 40,000자 제한을 유지하며 초과 시 최신 계획 번호의 완전한 결과를 우선합니다. 원문이 필요한 선행 Step은 Planner가 직접 의존성에 포함해야 합니다. Final Result는 모든 필요한 단계가 완료된 뒤 검증된 final Step 출력으로만 결정합니다.

Retry 1회와 Fallback 1회는 **Loop 전체 공유 예산**입니다. 비동기 대기/후보 조회 전에 동기적으로 예약하여 동시 실패가 각각 예산을 쓰지 못하게 합니다. 표시 횟수는 실제 추가 요청 시작 때 증가합니다. Fallback 대상 Provider가 다른 Step에서 사용 중이면 취소 가능한 슬롯 대기를 합니다. Fallback 요청 자체에 추가 Retry/연쇄 전환은 없습니다. 검토 배정은 직접 선행 결과 중 마지막 계획 번호의 실제 담당 AI를 기준으로 최소 조정하며, 여러 선행 AI 모두와 다른 검토 AI를 보장하지는 않습니다. 최대 호출 수는 계속 **Planner 2 + Step 5 + Retry 1 + Fallback 1 = 9회**입니다.

사용자 중지는 모든 해당 Loop 요청을 Abort하고 cancelled로 끝납니다. 복구 불가능한 Step 실패는 실패 원인을 먼저 기록하고 형제 요청을 내부적으로 Abort한 뒤 **모든 실행 정리를 기다려 failed**로 끝냅니다. 내부 Abort를 사용자 취소로 오인하지 않습니다. 먼저 관찰된 사용자 취소 또는 최종 실패 결정이 이후 경합의 기준이며 terminal 업데이트는 한 번입니다. 이미 완료된 결과는 보존하고 미시작 단계는 pending, 중단된 형제 단계는 cancelled로 남습니다. 취소와 실패 이후 새 Step은 시작하지 않습니다. main은 요청별 controller를 finally에서 제거하고 다른 ID 취소는 no-op입니다. Test Connection은 기존 별도 경로로 유지합니다.

UI 카드와 상태 enum은 유지합니다. 독립 단계가 함께 진행되면 여러 카드에 동시에 진행 중이 표시되며 접근성 안내도 현재 단계들을 알립니다. 추가 슬롯 설정 화면이나 Workflow Editor는 없습니다. 병렬 실행은 순간 API 사용량을 높일 수 있고 Abort 이전에 처리된 요청 비용은 발생할 수 있습니다. 9회 제한은 토큰·금액 제한이나 중복 과금 방지를 의미하지 않습니다.

## 수동 AI 협업 v0.1

**단일 AI**에서는 기존처럼 AI 하나를 선택해 실행합니다. **실행 방식 → 직접 협업**을 선택하면 **작업 AI(Primary)**와 **검토 AI(Reviewer)**를 직접 지정할 수 있습니다. 현재는 설정된 서로 다른 Provider 두 개를 선택해야 합니다. Mock AI는 실제 AI가 아닌 개발·테스트용 예시이며 목록에서도 테스트용으로 표시합니다.

**Start Loop**를 누르면 `draft-review-improve` strategy가 다음을 순차 실행합니다.

1. **WORK / 초안 작성:** 작업 AI에 원래 사용자 요청을 보냅니다.
2. **REVIEW / 검토:** 검토 AI에 원래 요청과 초안을 보내 오류·누락·개선점을 받습니다.
3. **IMPROVE / 개선:** 작업 AI에 원래 요청·초안·검토 의견을 보내 개선본을 받습니다.
4. **DELIVER:** 개선본을 Final Result에 표시합니다. 이 단계는 추가 AI 호출이 아닙니다.

검토·개선은 정확히 **1회**, 두 실제 AI를 쓰면 **총 3회 API 요청**입니다. 화면 진입·AI 선택·새로고침으로 자동 실행하지 않습니다. Mock이 맡은 단계는 외부 요청을 보내지 않습니다. 병렬 실행·자동 retry·fallback·반복 검토는 없습니다. 각 단계의 역할, 담당 AI, 상태, 시작/종료 시각을 표시하며 초안·검토 의견·개선본을 접어서 확인할 수 있습니다. 실패하면 해당 AI와 단계를 안내하고 이후 호출을 멈춥니다. 실패한 Loop에는 최종 결과를 표시하지 않습니다.

실행 서비스는 기존 순차 엔진을 재사용합니다. strategy는 단계·역할 배정과 provider-neutral 요청만 구성하며 회사별 API 형식은 알지 않습니다. WORK→REVIEW→IMPROVE는 이 strategy의 계획이며 모든 Loop의 고정 단계가 아닙니다. 다른 계획도 같은 엔진으로 실행할 수 있습니다. Provider 간에는 원래 요청과 필요한 단계 output만 전달하며 credential·설정·로그·전체 앱 상태를 넣지 않습니다. 기존 실행·설정 IPC와 main의 HTTP·암호화 경계는 그대로 유지합니다.

## AI 연결 화면

상단 **Connections**에서 등록된 AI의 종류, 사용 가능 여부와 설정 부족 이유를 확인합니다. **Loop**로 돌아가도 입력과 실행 중인 작업·최종 결과는 유지됩니다. Loop의 AI 선택과 Connections 카드는 같은 공개 연결 목록을 사용하며, 사용할 수 없는 AI는 선택할 수 없습니다.

- **Mock AI:** 개발·테스트용 예시 AI이며 인터넷 없이 사용할 수 있습니다.
- **Claude:** Anthropic 공식 API로 텍스트 작업을 실행합니다. 모델과 키를 독립적으로 설정하며 연결 상태 표시는 OpenAI-compatible과 같습니다.
- **OpenAI-compatible:** 앱에 저장한 설정 또는 환경 변수 설정이 유효하면 **설정 완료**, 부족하면 **설정 필요**와 짧은 이유를 표시합니다. 설정 완료(`configured`)는 실제 인증·서버 연결 성공을 뜻하지 않습니다. 그 밖의 사용 불가 상태는 **사용할 수 없음**으로 표시합니다.

설정된 외부 AI 카드의 **연결 확인** 버튼을 누르면 실제 서버에 작은 요청을 한 번 보냅니다. 설정 상태와 별도로 **확인 전 → 확인 중 → 연결 성공 / 연결 실패**, 마지막 확인 시각을 표시합니다. API 사용 요금이 발생할 수 있으며, 앱 시작·화면 진입·렌더링·새로고침·주기적 검사로 자동 호출하지 않습니다. 확인 중에는 버튼과 main 양쪽에서 같은 AI의 중복 확인을 막습니다. 설정이 부족하면 버튼이 비활성화되고, 직접 IPC를 호출해도 네트워크 요청 전에 거부합니다. 외부 연결이 없는 Mock에는 확인 버튼이 없습니다.

연결 실패는 설정 필요, 인증 실패, 서버 연결 불가, 서버 응답 오류, 지원하지 않는 응답, 그 밖의 연결 오류로 안내합니다. 실패해도 `configured`, AI 선택, 입력, 실행 중인 Loop와 최종 결과는 바뀌지 않습니다. 확인 결과는 앱 메모리에만 보관하고 화면 전환·설정 새로고침에는 유지하며 창을 다시 로드하거나 앱을 재시작하면 **확인 전**으로 돌아갑니다.

화면의 **새로고침**은 실행 중인 앱의 공개 상태만 다시 조회합니다. API 요청이나 환경 변수 재로딩은 하지 않습니다. 앱 내 저장·수정·제거는 즉시 반영하고, 환경 변수 변경은 앱을 다시 시작해야 합니다. 목록 조회 실패 시 안내문을 표시하고 오래된 목록으로 새 작업을 시작하지 않으며, 새로고침 성공 후 다시 사용할 수 있습니다.

**연결 설정**에서 OpenAI-compatible은 Base URL·Model·API Key, Claude는 Model·API Key를 입력하고 **저장**합니다. 각 Provider에 연결 하나씩 독립적으로 설정할 수 있습니다. Claude는 Anthropic 공식 endpoint를 사용하므로 서버 주소를 입력하지 않습니다. **연결 수정**에서 키를 비워 두면 현재 키를 유지하며 새 키를 입력하면 교체합니다. 저장된 키 원문은 수정 화면으로 보내지 않습니다. 키 입력란은 password이며 저장 요청 직후 비워지고 취소·화면 이탈 시 제거됩니다. **저장과 연결 확인은 별도 동작**이며 저장만으로 외부 API를 호출하지 않습니다.

저장·수정 후 해당 Provider만 교체하므로 앱 재시작 없이 Test Connection과 다음 Loop에 반영됩니다. 수정한 Provider의 이전 연결 확인 결과만 초기화하며 다른 Provider의 확인 결과와 기존 Loop 결과는 유지합니다. 작업·연결 확인 중에는 설정 변경을 막고, 저장·제거 중에는 실행·중복 변경을 차단합니다. **연결 제거**는 저장 설정과 암호화된 키를 함께 삭제하며, 환경 변수 설정이 있으면 그 연결로 돌아갑니다. 카드에 현재 설정 출처를 표시합니다.

### 키 보호와 설정 우선순위

Windows에서는 Electron 공식 [safeStorage](https://www.electronjs.org/docs/latest/api/safe-storage)의 비동기 암호화 API와 DPAPI 기반 OS 사용자 보호를 사용합니다. 암호화 가능 여부를 확인하고 사용할 수 없으면 저장을 거부하며 평문 fallback은 없습니다. v0.1의 앱 내 키 저장은 Windows만 지원합니다. DPAPI는 다른 OS 사용자로부터 보호하지만 같은 Windows 사용자 권한으로 실행되는 모든 프로그램에 대한 격리를 보장하지는 않습니다.

파일은 Electron `app.getPath('userData')` 아래 `openai-compatible-connection.json`과 `anthropic-connection.json`에 각각 저장합니다. 기존 OpenAI v1 파일의 이름·형식은 그대로 유지하며 migration이나 삭제가 필요하지 않습니다. Claude 파일에는 Base URL 필드가 없습니다. Windows 기본 위치는 사용자 AppData/Roaming 아래 앱 전용 폴더이며, 프로젝트 저장소와 별개입니다. Provider ID·서버 주소·모델·파일 버전은 비밀이 아닌 설정으로 저장하고 키는 OS로 암호화한 바이트만 저장합니다. JSON의 base64는 암호문 직렬화용이며 암호화 자체가 아닙니다. 임시 파일에도 암호문만 쓰고 파일 교체가 성공한 뒤 runtime에 반영합니다.

우선순위는 Provider마다 독립적으로 **앱 저장 설정 → 시작 시 읽은 환경 변수 → 미설정**입니다. 한 Provider의 저장·삭제·손상은 다른 Provider의 credential과 설정을 변경하지 않습니다. 저장 파일이 손상되거나 읽기·복호화에 실패하면 환경 변수로 조용히 전환하지 않고 해당 연결을 사용 불가로 표시합니다. 새 키로 다시 저장하거나 연결을 제거할 수 있고 Mock은 계속 동작합니다. 저장·제거 실패 시 기존 runtime 설정을 유지합니다. 환경 변수 키를 사용 중이라면 키를 비운 채 저장해 해당 키를 암호화 저장할 수도 있습니다.

신규 키는 사용자가 입력하는 동안 renderer 메모리에 잠시 존재하고 저장 IPC로 main에 전달됩니다. React state, localStorage/sessionStorage, 로그, analytics에 저장하지 않습니다. main은 저장 키·암호문·Authorization·raw config·stack을 renderer에 반환하지 않습니다. 편집용 공개 정보에는 검증된 Model과 OpenAI에만 필요한 Base URL, `hasApiKey`, 설정 출처·저장 여부만 포함합니다. 알려진 키를 포함하는 잘못된 환경 변수 메타데이터는 표시하지 않습니다.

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

## 개발용 Provider 연결

OpenAI-compatible의 지원 형식은 **텍스트·비스트리밍 `POST {base URL}/chat/completions` 한 가지**입니다. `model`, `messages`(user 텍스트), `stream: false`를 보내고 `choices[0].message.content` 문자열을 읽습니다. 인증은 `Authorization: Bearer ...` 헤더입니다. [공식 Chat Completions 요청 형식](https://developers.openai.com/api/reference/resources/chat/subresources/completions/methods/create)을 사용하며 SDK 의존성 없이 main process의 표준 `fetch`로 호출합니다. Responses API, 도구 호출, 이미지, 스트리밍은 지원하지 않습니다. 선택한 서버·모델이 이 형식을 지원해야 합니다.

연결 확인도 같은 endpoint를 사용하며 입력은 `Reply with OK.`, 출력 제한은 `max_completion_tokens: 16`, 대기 제한은 15초입니다. 이 출력 제한은 reasoning 토큰도 포함합니다. 서버·모델이 해당 필드를 지원해야 하며, 미지원 시 다른 형식으로 재시도하지 않습니다. 정상 텍스트 응답 또는 출력 제한으로 끝난 유효한 빈 문자열 응답(`finish_reason: length`)을 연결 성공으로 인정합니다. 이는 해당 시점의 인증·API 접근 확인이며 답변 품질을 보장하지 않습니다. 생성된 텍스트와 원격 오류 본문은 확인 결과에 포함하지 않습니다. 일반 Loop 작업은 기존처럼 비어 있지 않은 결과를 요구합니다.

앱을 시작할 PowerShell 세션에서 다음 **placeholder를 본인 설정으로 바꿉니다**. Base URL은 `/chat/completions` 앞부분(예: `https://api.openai.com/v1`)입니다. 모델은 계정/서버에서 사용 가능한 ID를 명시해야 하며 자동 선택하지 않습니다.

```powershell
$env:SEOHOKIM_LOOP_OPENAI_BASE_URL = 'https://your-provider.example/v1'
$env:SEOHOKIM_LOOP_OPENAI_MODEL = 'your-model-id'
# 키를 명령 기록에 직접 입력하지 않도록 숨김 입력으로 읽습니다.
$providerCredential = Read-Host 'Provider API key' -AsSecureString
$env:SEOHOKIM_LOOP_OPENAI_API_KEY = [System.Net.NetworkCredential]::new('', $providerCredential).Password
npm.cmd run dev
# 앱 종료 후 현재 셸에서도 키를 지웁니다.
Remove-Item Env:SEOHOKIM_LOOP_OPENAI_API_KEY
Remove-Variable providerCredential
```

세 값은 Electron main이 시작할 때 읽으며 앱 저장 설정이 없을 때 fallback으로 사용합니다. 환경 변수 변경 후 앱을 재시작하세요. 앱은 `.env`를 자동으로 읽거나 생성하지 않습니다. API key가 없는 로컬 서버도 현재 어댑터에는 비어 있지 않은 개발용 값이 필요합니다. HTTPS를 사용하며 로컬 테스트용 `localhost`, `127.0.0.1`, `[::1]`만 HTTP를 허용합니다. URL의 사용자 정보, query, fragment는 허용하지 않고 HTTP redirect도 따르지 않습니다. Base URL은 본인이 신뢰하는 서버로 설정하세요.

**실제 key나 credential 파일을 Git에 commit하지 마세요.** 기존 `.gitignore`는 `.env`, `.env.*`를 제외합니다(`.env.example`은 예외이므로 placeholder만 허용). `VITE_` 변수, 코드, README, 테스트에 실제 key를 넣지 마세요. 환경 변수 키는 main의 비공개 설정에만 보관하고 renderer 생성 전에 main 환경 변수에서 제거합니다. 실행한 부모 PowerShell 세션의 환경 변수는 위 명령으로 별도 제거해야 합니다. 기존 키를 renderer bundle·bridge 응답·URL·localStorage/sessionStorage에 전달하거나 저장하지 않습니다.

설정 유무를 검사해 선택 목록의 사용 가능 여부를 표시합니다. 이는 인증 성공이나 서버 연결 성공을 뜻하지 않습니다. 설정이 없어도 Mock은 항상 사용할 수 있으며, 실제 Provider를 선택하고 Start Loop를 누르거나 Connections에서 연결 확인을 누를 때 요청이 서버로 전송됩니다. API 사용 요금이 발생할 수 있습니다.

### Claude 연결

Connections의 **Claude → 연결 설정**에서 계정에서 사용 가능한 Model ID와 API Key를 저장한 뒤 **연결 확인**을 누릅니다. Loop의 **사용할 AI**에서 Claude를 선택하면 한 작업 요청이 전송됩니다. 모델은 문자열로 지정하며 자동 조회·선택하지 않습니다.

어댑터는 [Anthropic 공식 Messages API](https://platform.claude.com/docs/en/api/messages/create)의 `POST https://api.anthropic.com/v1/messages`를 사용합니다. `x-api-key`, `anthropic-version: 2023-06-01` 헤더와 `model`, `messages`, `max_tokens`, `stream: false`를 전송합니다. 텍스트 content block을 내부 `{ output }`으로 합치며 raw 응답을 Loop로 전달하지 않습니다. Loop 출력 한도는 2,048 토큰·60초, 명시적 연결 확인은 `Reply with OK.`·16 토큰·15초입니다. 비어 있지 않은 텍스트 응답만 성공으로 인정합니다. 도구·이미지·thinking block·스트리밍은 현재 범위 밖이며 해당 응답은 형식 오류로 처리합니다. 인증(401/403), 네트워크/timeout, HTTP 오류와 잘못된 응답은 기존 안전한 오류 체계로 변환하고 원격 오류 본문·헤더·stack은 반환하지 않습니다. Adapter 자체의 redirect나 자동 retry는 없습니다. Auto application 계층에서만 아래의 제한된 재시도를 적용합니다.

Claude도 같은 Windows safeStorage/DPAPI 저장 로직을 사용하며 기존 저장 키를 renderer에 반환하지 않습니다. 개발용 환경 변수 fallback은 다음과 같습니다.

```powershell
$env:SEOHOKIM_LOOP_ANTHROPIC_MODEL = 'your-claude-model-id'
$claudeCredential = Read-Host 'Claude API key' -AsSecureString
$env:SEOHOKIM_LOOP_ANTHROPIC_API_KEY = [System.Net.NetworkCredential]::new('', $claudeCredential).Password
npm.cmd run dev
Remove-Item Env:SEOHOKIM_LOOP_ANTHROPIC_API_KEY
Remove-Variable claudeCredential
```

앱에 저장한 Claude 설정이 있으면 그것이 우선합니다. main이 시작 시 키를 읽고 renderer 생성 전 환경 변수에서 제거합니다. 실제 키를 코드·문서·테스트·Git에 넣지 마세요. `.gitignore`는 두 Provider의 credential 파일과 임시 파일도 제외합니다.

## 검증

```powershell
npm.cmd run typecheck
npm.cmd run build
npm.cmd test
npm.cmd run test:desktop
npm.cmd run test:provider
npm.cmd run test:settings
npm.cmd run test:anthropic
npm.cmd run test:collaboration
npm.cmd run test:auto
npm.cmd run test:auto-retry
npm.cmd run test:auto-fallback
npm.cmd run test:parallel
npm.cmd run test:cancellation
npm.cmd run test:export
npm.cmd run test:history
npm.cmd run test:history-resave
npm.cmd run test:history-search
```

개발 모드의 동일한 흐름도 검사하려면, 빌드 후 실행 중인 개발 서버를 닫고 `node scripts/smoke.mjs --dev --background`, `node scripts/provider-smoke.mjs --dev --background`, `node scripts/settings-smoke.mjs --dev --background`, `node scripts/anthropic-smoke.mjs --dev --background`, `node scripts/collaboration-smoke.mjs --dev --background`를 순차 실행합니다.

- `test`: Node 기본 테스트 러너로 빈 요청, 초기 상태, 계획 생성·교체, 순차 상태 전이, 완료 결과, Provider 실패, 중복 실행 방지를 검증합니다. 지연 함수를 주입하므로 실제 타이머를 기다리지 않습니다.
- `test:history`: 격리 임시 프로필과 숨긴 실제 Electron으로 Windows 암호화 파일, 완료 시 자동 보관, 정상 종료/재시작 복원, 삭제 확인·취소·재시작 후 삭제 유지, 진행 중 화면 이동, Auto/Single/Manual, 암호화 불가, 손상/미지원 버전, 보안 및 과거 Markdown 저장을 검증합니다. 개발 모드는 빌드 후 `node scripts/history-smoke.mjs --dev --background`로 실행합니다. 실제 사용자 기록이나 외부 AI를 사용하지 않습니다. Markdown 저장 창의 선택 결과만 테스트에서 대체하며 현재 결과의 네이티브 Windows 저장창·덮어쓰기 직접 조작은 아래 21차 검증에서 별도로 확인했습니다.
- `test:history-resave`: 숨긴 실제 Electron과 임시 프로필에서 암호화 실패 → 수동 재저장, 반복 실패, 동기 연타, 자동/수동 저장 대기 중 새 실행 차단, 응답 유실 후 중복 없는 저장, 화면 전환, 미보관 결과 교체 확인, Markdown Export, 최소 창 크기, 실제 재시작 후 복원과 미보관 결과의 한계를 검증합니다. 기존 main handler를 테스트에서 감싸 저장/실행/연결 확인 횟수를 세며 원래 IPC 검증과 Store를 그대로 실행합니다. 개발 모드는 빌드 후 `node scripts/history-resave-smoke.mjs --dev --background`입니다.
- `test:history-search`: 임시 프로필의 숨긴 Electron에서 제목/요청 검색, 정렬, 빈 기록/결과 없음, 빠른 입력·늦은 응답, 새 기록과 삭제 연동, 상세·Markdown Export, 손상/목록 오류, 실제 재시작, 최소 창 크기, 검색 중 복호화/AI/외부 요청 0회를 검증합니다. 개발 모드는 빌드 후 `node scripts/history-search-smoke.mjs --dev --background`입니다. 실제 사용자 기록이나 외부 AI를 사용하지 않으며 Markdown 대화상자는 선택 결과만 대체합니다.
- `test:export`: 기본적으로 숨긴 Electron 창에서 실행합니다. 개발 모드는 빌드 후 `node scripts/export-smoke.mjs --dev --background`로 별도 실행합니다. 세 모드의 실제 임시 Markdown 파일·UTF-8 바이트 비교, 상태 전체 보존, 추가 API 요청 0회, 취소·쓰기 실패·재시도·중복 방지·최소 창 크기·보안 경계를 검증합니다. 실제 저장 handler와 파일 writer는 그대로 사용하고 **네이티브 대화상자의 선택 결과만 main 테스트 경계에서 대체**합니다. Windows 대화상자의 실제 화면 조작과 덮어쓰기 확인창 클릭은 이 자동 검증에 포함되지 않습니다. 외부 유료 API와 사용자 문서 대신 격리 임시 경로·가짜 키·로컬 HTTP 서버를 사용합니다.
- `test:desktop`: 빌드 후 `playwright-core`로 **실제 Electron 창**을 열고 입력 → 시작 → 단계 진행 → 완료를 확인합니다. 빈 입력, 새 Loop, 최소 창 크기·긴 텍스트, 렌더러 오류와 Connections 이동·새로고침·조회 실패 복구도 검사합니다. 별도 브라우저 다운로드나 E2E 프레임워크 설정은 필요 없습니다. GUI 사용 가능한 Windows 세션이 필요합니다.
- Provider 단위 테스트는 fake fetch로 Registry, 요청 생성·응답 파싱, 설정/키/URL/네트워크/HTTP/파싱 오류, 키 비노출, IPC 입력·호출자 검증, Loop 실패 상태를 검사합니다. 기존 444개 테스트를 유지하고 검색 규칙·안정 정렬·100개 기록의 재읽기 방지·목록 갱신·손상 격리·로컬 처리·IPC 검증 24개를 추가해 총 468개를 검증하던 기준에 첨부 입력·IPC·Adapter·실행/취소 검증 29개를 추가해 497개를 유지하고 PDF 검증 27개를 추가한 524개에 Preview 검증 9개를 추가하여 533개를 유지하고 Provider 완료 사유 검증 13개를 추가하여 현재 총 546개를 검증합니다. 저장 단위 테스트는 주입된 테스트 암호화 구현과 임시 폴더를 사용하며 OS 키 저장소나 실제 credential에 의존하지 않습니다.
- `test:provider`: 실제 Electron과 임시 loopback HTTP 서버로 설정 완료된 Connections 카드·키 비노출, Provider 선택 → preload → main → HTTP → 최종 결과, HTTP/파싱 실패, 실패 후 재실행, Mock 복귀를 검사합니다. 연결 확인의 성공·401·500·잘못된 JSON/응답 형식·네트워크 실패, 중복 클릭과 IPC 차단, 최소 창 크기, 화면 전환·새로고침·Loop 보존도 검증합니다. 테스트용 가짜 키만 사용합니다. 기본 자동 테스트와 두 desktop 테스트는 외부 AI 서버를 호출하지 않습니다.
- 실행 캡처와 검증 기록은 Git에서 제외한 `artifacts/`에 저장됩니다.
- `test:cancellation`: 실제 Electron과 두 느린 로컬 HTTP 서버로 Auto Planner·각 Step, Single OpenAI/Claude, Manual 각 위치의 취소를 검증합니다. 헤더 대기·부분 본문 읽기 도중 취소와 앱 종료에서 **서버 측 client 연결 종료 10건**을 확인합니다. Mock 취소·정상 재실행, 완료된 중간 결과 보존, 후속 호출 없음, 늦은 응답, 화면 전환, 중복 중지, 최소 창 크기, 동시에 진행하던 연결 확인의 독립성도 검사합니다. 개발 검증은 빌드 후 `node scripts/cancellation-smoke.mjs --dev`입니다. 가짜 키·임시 프로필·로컬 HTTP만 사용하며 외부 유료 지연 요청은 만들지 않습니다.
- `test:auto`: 실제 Electron과 두 로컬 HTTP 서버로 Auto 전체 경로를 검증합니다. 두 AI를 사용하는 동적 5단계와 각각의 단독 AI 2단계, 계획 HTTP/JSON 실패, 모든 단계 위치의 실패 중단, 중복 Start, 화면 전환·최소 창 크기, secret 비노출을 검사합니다. production은 `npm.cmd run test:auto`, development는 빌드 후 `node scripts/auto-smoke.mjs --dev`입니다. 테스트는 임시 프로필·가짜 키만 사용하며 실제 사용자 설정과 외부 서버에 접근하지 않습니다.
- `test:auto`의 Recovery 검증: 두 AI 연결·OpenAI 단독·Claude 단독 각각의 복구 성공, 두 번 invalid, 복구 HTTP 중지, 중지 후 정상 새 Loop를 검사합니다. 환경별 로컬 요청 총 57회, 서버에서 관찰한 복구 중 client 연결 종료 3건입니다. 정상 계획 1회·복구 계획 2회, 실패/중지 후 작업 0회와 복구 UI도 실제 Electron 경로로 확인합니다.
- `test:auto-retry`: 실제 Electron과 로컬 HTTP로 정상 실행, 동일 Step 재시도 성공·실패, Loop 예산 소진, 401·429 비재시도, 대기 중 취소, 재시도 HTTP Abort, 새 Auto 실행, Planner Recovery+Retry의 8회 사례를 검사합니다. 두 AI 연결의 재시도 최종 실패·예산 소진에서는 Fallback 추가 한 번도 검증합니다. 두 AI 연결과 OpenAI/Claude 각각 단독 연결에서 실행하며, 환경별 119회 로컬 요청과 서버에서 관찰한 재시도 연결 종료 3건을 확인합니다. production은 `npm.cmd run test:auto-retry`, development는 빌드 후 `node scripts/auto-retry-smoke.mjs --dev`입니다. 가짜 키·임시 프로필만 사용합니다.
- `test:auto-fallback`: 실제 Electron에서 양방향 Fallback 성공, final 담당 AI 표시, 후속 review 배정 조정, 최종 실패·후보 없음·직전 설정 삭제·401 차단, 두 예산 소진, 새 Loop, Planner Recovery와 합산 **정확히 9회**, 전환 중 취소를 검사합니다. 환경별 로컬 요청 62회와 서버에서 관찰한 Fallback HTTP 연결 종료 1건, 공개 상태·화면·로그의 secret 비노출, 화면 전환·최소 창 배치도 확인합니다. production은 `npm.cmd run test:auto-fallback`, development는 빌드 후 `node scripts/auto-fallback-smoke.mjs --dev`입니다. 임시 프로필·가짜 키·로컬 HTTP만 사용하고 사용자 설정이나 외부 유료 API에 접근하지 않습니다. 다른 작업을 방해하지 않고 검사하려면 `node scripts/auto-fallback-smoke.mjs --background`를 사용하고 개발 모드에는 `--dev`도 추가합니다. 이 옵션은 검증 전용 bootstrap에서 창 표시·포커스를 차단하고 Electron의 offscreen 렌더링을 켭니다. 제품 main/preload/IPC와 보안 설정은 그대로 실행합니다. 숨김 모드에서도 DOM 배치를 검사하고 새 paint 프레임의 실제 viewport를 저장합니다. 전체 페이지 캡처는 아니며, timeout·빈 이미지·내용 없는 이미지·창 노출은 검증 실패로 처리합니다. 기존 native 숨김 캡처의 빈 화면/오래된 프레임을 성공으로 간주하지 않습니다.
- `test:parallel`: 두 실제 Adapter와 로컬 HTTP 서버에서 요청 두 개가 모두 도착한 뒤 응답을 해제해 overlap을 증명합니다. 의존/레거시 순서, Context 순서·무관 결과 제외, 두 요청 전체 취소(서버 연결 종료 2건), 실패 시 형제 중단(1건), Retry/Fallback 슬롯 대기, 정확히 9회 요청, 각 Provider 단독 직렬 실행을 검사합니다. 개발·프로덕션 각각 52회 로컬 요청입니다. `npm.cmd run test:parallel`은 기본 백그라운드이며 개발 모드는 빌드 후 `node scripts/parallel-smoke.mjs --dev --background`입니다. 다른 Desktop smoke도 `--background`로 실행할 수 있고 창 비노출 상태와 실제 숨김 캡처를 검사합니다. Vite 포트 공유 때문에 smoke들은 순차 실행하세요.
- `test:collaboration`: 실제 Electron과 두 로컬 HTTP 서버로 OpenAI→Claude→OpenAI 및 Claude→OpenAI→Claude를 검증합니다. 두 서버가 초안·검토 의견의 실제 요청 포함 여부를 검사합니다. 단계별 진행·역할·output, 최종 개선본, 세 위치의 실패 중단, 빠른 중복 클릭, 화면 전환, 최소 창 크기, 단일 AI 복귀를 검증하며 실제 credential이나 외부 API는 사용하지 않습니다.
- `test:anthropic`: 실제 Electron과 임시 사용자 프로필로 세 카드, Claude 저장·수정·키 유지/교체, Windows 암호화, 재시작 복원, 설정 우선순위, 양방향 삭제 분리, Claude/OpenAI/Mock Loop를 검증합니다. 로컬 HTTP 서버가 성공·인증·서버·파싱·네트워크 오류를 재현합니다. 공식 Claude 주소를 로컬 서버에 연결하는 transport 대체는 Playwright의 main 테스트 경계에만 있으며 제품의 UI·환경 변수·IPC에 테스트 endpoint를 추가하지 않았습니다.
- `test:settings`: 임시 사용자 프로필과 가짜 키로 실제 Windows safeStorage 암호화·복호화, 키 공란 수정·교체, 재시작 복원, 환경 변수 우선순위·삭제 fallback, 손상 파일 복구, 최소 창 크기, 저장 Provider의 연결 확인과 Loop 실행을 로컬 HTTP 서버로 검증합니다. 실제 사용자 설정을 수정하거나 외부 AI를 호출하지 않습니다.

실제 서버 smoke test는 위 세 환경 변수를 설정한 상태에서 **별도로** 실행합니다.

```powershell
npm.cmd run smoke:provider
```

실제 Electron 화면에서 `SEOHOKIM_LOOP_SMOKE_OK` 응답을 요청하는 짧은 작업을 한 번 전송하고 최종 결과와 보안 경계를 검사합니다. 환경 변수 중 하나라도 없으면 `SKIP`으로 종료하며 실패가 아닙니다. 설정은 있지만 인증/서버 호출이 실패하면 검증 실패입니다. 키·endpoint·응답 본문은 콘솔/검증 JSON에 기록하지 않습니다. 성공 화면 캡처에는 생성 결과가 포함됩니다.

이번 연결 확인만 실제 서버에서 검증하려면 동일한 환경 변수 설정 후 별도로 실행합니다.

```powershell
npm.cmd run smoke:connection
```

실제 Connections 화면의 버튼을 한 번 눌러 연결 성공과 시각 표시를 확인합니다. Loop 작업은 전송하지 않습니다. credential이 없으면 `SKIP`이며, 연결 확인의 생성 텍스트는 화면·로그에 표시하지 않습니다.

Claude 외부 smoke는 위 Anthropic 환경 변수를 설정한 뒤 `npm.cmd run smoke:anthropic`으로 별도 실행합니다. 실제 Electron에서 짧은 **연결 확인 한 번**만 수행하고 생성 텍스트는 저장하지 않습니다. credential 또는 Model이 없으면 `SKIP`이며 실패가 아닙니다. 기본 단위·Desktop 테스트에서는 외부 Claude API를 호출하지 않습니다.

외부 협업 smoke는 두 Provider의 환경 변수 설정(키 2개, 모델 2개, OpenAI Base URL)이 모두 있을 때만 `npm.cmd run smoke:collaboration`으로 별도 실행합니다. OpenAI 작업 AI와 Claude 검토 AI로 협업 한 번, 총 3회 요청하며 사용 요금이 발생할 수 있습니다. 하나라도 없으면 `SKIP`입니다. 키·요청 헤더·생성 결과를 검증 로그에 기록하지 않습니다.

외부 Auto smoke는 하나 이상의 실제 Provider 환경 변수 설정이 완전할 때 `npm.cmd run smoke:auto`로 실행합니다. 비용을 **API 요청 1회**로 제한하기 위해 실제 Electron IPC를 통과하는 **Planner 호출과 plan validation만** 확인하고 작업 단계는 실행하지 않습니다. 이 smoke는 두 번째 요청을 IPC 전에 차단하므로 외부 계획이 invalid이면 추가 비용 없이 실패합니다. 전체 Auto 또는 외부 복구의 검증을 의미하지 않습니다. 환경 설정이 없으면 `SKIP`이며 실패가 아닙니다. 실제 plan·키·본문은 로그에 남기지 않습니다. 전체 Auto의 계획→복구→실행→최종 결과 검증은 위 로컬 통합 테스트에서 수행합니다. 환경 변수에는 실제 값을 로컬에서만 설정하고 `.env`·키·credential 파일을 Git에 커밋하지 마세요.

## 구조

```text
electron/main.cts              Windows 창과 렌더러 격리 설정
electron/preload.cts           고정 Provider/연결 설정 작업만 노출하는 contextBridge
electron/provider-runtime.ts   저장 설정 우선순위, 안전한 공개 정보, 해당 Provider 교체
electron/connection-store.ts   main 전용 검증·암호화 저장·읽기·삭제
electron/provider-gateway.ts   요청 검증, Loop별 최대 두 활성 요청, 안전한 오류 응답
electron/provider-ipc.ts       main frame·window·URL 검증과 취소를 포함한 일곱 IPC handler
electron/result-export-ipc.ts  최종 결과 저장 전용 여덟 번째 IPC와 sender 검증
electron/result-export.ts      Windows 저장 대화상자 옵션·검증·UTF-8 파일 교체
electron/history-store.ts      완료 스냅샷 전용 암호화 파일·개수/크기 제한·저장/조회/삭제
electron/history-ipc.ts        History 4개 작업의 호출자·인자 검증과 안전한 오류
src/domain/loop-history.ts     버전 1 DTO·명시적 필드 선택·검증·요약/읽기 전용 변환
src/application/history-ipc.ts History 전용 계약과 안전한 저장 안내
src/application/save-history.ts 실행과 독립적인 완료 스냅샷 전달
src/ui/use-history-save.ts     한 번 자동 보관·수동 재저장·상태/중복 요청/새 실행 보호
src/ui/History.tsx             기록 목록·상세·개별 삭제 확인
tests/history.test.ts          암호화 저장·복원·오류·입력 경계·독립성 검증
scripts/history-smoke.mjs      실제 DPAPI 파일·재시작·삭제·과거 Export 검증
scripts/history-resave-smoke.mjs  수동 재저장·응답 유실·중복 방지·미보관 결과 보호 검증
scripts/history-search-smoke.mjs  로컬 검색·상세/삭제 연동·검색 중 복호화/AI 호출 없음 검증
src/application/result-export.ts  공통 완료 결과 조건과 최소 export 계약
src/ui/ResultExport.tsx        결과 카드 저장 버튼·중복 방지·결과 안내
tests/result-export.test.ts    저장·취소·오류·원문·IPC·Loop 보존 테스트
scripts/export-smoke.mjs       세 실행 모드의 실제 임시 파일 저장 검증
electron/providers/openai-compatible.ts  main 전용 Chat Completions 어댑터
electron/providers/anthropic.ts  main 전용 공식 Messages 어댑터
src/App.tsx, src/ui/           입력·진행·결과 화면, React 상태 연결
src/ui/Connections.tsx         AI 연결 카드, 설정 새로고침과 명시적 연결 확인
src/ui/ConnectionEditor.tsx    공통 Model·일시적 password 입력, OpenAI 전용 Base URL
src/ui/use-connections.ts      두 화면이 공유하는 공개 상태 조회·확인 결과 메모리 상태
src/ui/connection-status.ts    내부 상태 코드를 사용자용 상태·문구로 변환
src/domain/loop.ts            Loop·Step 모델과 초기 생성 검증
src/domain/step-dependencies.ts  명시적 의존성·최종 단계 도달 검증
src/providers/execution-limits.ts  main/renderer 공통 최대 동시 Step 수
src/application/provider-slots.ts  Provider별 요청 슬롯과 취소 가능한 대기
src/application/loop-service.ts  공통 Step 실행, 기존 순차/의존성 병렬 실행·실패 처리
src/application/mock-planner.ts  현재 데모의 예시 계획
src/application/draft-review-improve.ts  초안·검토·개선 전략과 중립 요청 구성
src/application/task-planner.ts  AIProvider 기반 동적 계획 생성·JSON 검증·한 번 형식 복구
src/application/auto-step-retry.ts  보수적인 오류 분류와 취소 가능한 1초 대기
src/application/auto-router.ts  가용 Pool 선택과 회사에 종속되지 않는 자동 배정
src/application/auto-loop-service.ts  계획 상태·문맥 제한과 기존 실행 엔진 연결
src/providers/ai-provider.ts  AIProvider 실행 계약과 선택적 연결 확인 capability
src/providers/connection-check.ts  연결 확인 공개 결과와 안전한 실패 안내
src/providers/connection-configuration.ts  설정 공개 타입·write-only 저장 요청·안내문
src/providers/mock-provider.ts  지연 주입이 가능한 Mock AI
src/providers/provider-registry.ts  Provider 등록·조회·공개 연결 상태
src/providers/provider-ipc.ts   공유 IPC 타입(키는 저장 요청에만 허용)
src/providers/ipc-provider.ts   renderer에서 AIProvider를 구현하는 IPC 어댑터
src/providers/provider-error.ts  안전한 오류 코드와 안내문
src/providers/cancellation.ts  취소 판별·선행 확인·대기 중단과 listener 정리
tests/loop.test.ts           실행 코어 테스트
tests/providers.test.ts, tests/provider-ipc.test.ts  Provider·IPC 테스트
tests/connections.test.ts      연결 표시 상태·공개 데이터 경계·조회 실패 테스트
tests/connection-check.test.ts  연결 확인·최소 요청·중복 차단·Loop 보존 테스트
tests/connection-settings.test.ts  저장·암호화·수정·삭제·runtime 통합 테스트
tests/anthropic.test.ts       Claude API·연결 분리·기존 파일 호환·Loop 통합 테스트
tests/collaboration.test.ts   협업 조합·context·상태·실패·중복·계약 독립성 테스트
tests/auto.test.ts            Auto 계획·라우팅·실행·조합·문맥 제한·보안 테스트
tests/planner-recovery.test.ts  계획 복구·prompt·호출 상한·취소 경합 테스트
tests/auto-step-retry.test.ts  재시도 정책·예산·문맥·취소·타이머·Adapter 통합
tests/auto-fallback.test.ts    후보 재조회·전환·예산·검토 배정·취소·Adapter 통합
tests/cancellation.test.ts    모든 실행 위치의 취소·signal·경합·ID·정리·연결 확인 분리
tests/parallel.test.ts        의존성·동시 실행·예산·취소·다중 controller 테스트
scripts/smoke-window.mjs     공통 숨김 창 실행 및 실제 viewport 캡처
scripts/parallel-smoke.mjs   실제 로컬 HTTP overlap·의존 순서 검증
scripts/                    데스크톱 실행 및 스모크 검증
```

실행 서비스는 주입받은 Planner의 단계 목록과 Provider를 사용합니다. 단계 이름·개수는 서비스에 고정되어 있지 않습니다. Auto에는 검증한 동적 계획을 주입하고 기존 단일·수동 협업 Planner는 유지합니다. 이전 단계 결과는 요청 구성기를 거쳐 전달하며, Auto는 검증한 `isFinal` 단계, 기존 실행은 마지막 단계의 output을 최종 결과로 사용합니다. 실패 시 나머지 단계는 대기로 남고 실행은 종료됩니다. Auto의 허용된 일시적 오류에만 같은 Step을 한 번 더 요청합니다. `retryCount`는 실제 추가 요청을 시작할 때 1이며, 나머지 Step은 0입니다.

Loop domain, Loop Service의 기존 구조를 유지합니다. Loop 상태·의존성 실행 제어는 renderer에 남고 Mock/실제 Provider 실행은 `IpcProvider → preload → main Registry → AIProvider.execute()`로 연결합니다. `AIProvider`에는 선택적 `testConnection(): Promise<void>`만 추가했습니다. Registry는 중복 ID를 거부하고 공개 연결 요약(`id`, `displayName`, `type`, `configured`, `unavailableReason`, 메서드 존재 여부에서 얻는 `supportsConnectionCheck`)만 반환합니다. URL·model·key는 이 요약에 포함하지 않습니다. 다른 종류의 Provider는 같은 계약으로 등록할 수 있으며 Loop Service는 OpenAI/Claude 구현을 import하지 않습니다.

`window.seohoKimLoop`는 기존 `listProviders()`, `executeProvider({ providerId, request })`, `testConnection(providerId)`에 `getConfiguration(providerId)`, `saveConfiguration({ providerId, model, apiKey?, ...providerFields })`, `removeConfiguration(providerId)`만 추가했습니다. main은 해당 창의 main frame과 정확한 renderer URL을 확인하고 payload의 필드·형식·크기를 검증합니다. 설정 작업은 `openai-compatible`, `anthropic` ID만 허용하고 각 ID의 필드를 검증합니다. Claude 저장 요청에는 URL·endpoint를 허용하지 않습니다. 파일 경로·shell 명령·임의 요청을 전달하는 API는 없습니다. 서버 URL은 설정 저장 시에만 검증해서 받으며 네트워크 요청은 연결 확인 또는 Loop 실행 때만 발생합니다. 기존 `seohokim-loop:providers:list`, `:execute`, `:test-connection`과 새 `seohokim-loop:connections:get`, `:save`, `:remove` channel을 사용합니다. `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`를 유지합니다.

연결 확인은 `renderer → preload → main gateway → Registry → Provider.testConnection()` 경로이며 API Key는 계속 main의 비공개 설정에만 있습니다. renderer 공개 결과는 성공 시 `{ ok: true, checkedAt }`, 실패 시 `{ ok: false, checkedAt, code, reason }`입니다. `checkedAt`은 ISO 시각이고 `reason`은 앱이 정한 짧은 안내입니다. 원격 본문·Authorization·설정·stack·생성 output은 반환하지 않습니다. 같은 Provider의 확인은 main의 별도 실행 중 목록으로 막으며 Loop 실행 잠금과 상태를 변경하지 않습니다.

설정 없음, API Key 없음, 잘못된 URL, 네트워크 실패, HTTP 실패, 파싱 실패, 실행 실패를 고정 오류 코드로 구분합니다. 원격 오류 본문·예외 stack을 IPC로 보내지 않습니다. main은 같은 Loop의 서로 다른 Provider 작업 요청을 최대 2개 실행하며 각 요청의 60초 timeout을 유지합니다. 다른 실행 ID의 요청과 동일 Provider 중복 요청은 BUSY로 거부합니다. IPC 입력은 작업 요청 20,000자, 단계 제목 200자, 이전 결과 최대 20개/합계 200,000자로 제한합니다. 허용된 Retry/Fallback으로도 복구하지 못하면 기존 Step/Loop의 `failed` 상태로 표시하며 Mock fallback은 없습니다. 연결 확인의 실패는 Connections에만 표시합니다.

Auto도 기존 실행 IPC와 HTTP·credential 경계를 재사용합니다. `ProviderRequest`의 선택적인 목표 문자열 `objective`(최대 2,000자)는 그대로 유지합니다. 취소를 위해 `window.seohoKimLoop.cancelExecution(executionId)`와 `seohokim-loop:execution:cancel` 하나를 추가한 기존 일곱 IPC를 유지하며, Markdown export까지 여덟 개이며, History 작업 네 개와 인자 없는 `selectTextFiles()` 한 개를 포함하면 현재 총 열세 개입니다. 취소 응답에는 성공 여부와 취소 대상 존재 여부만 있고 controller·키·URL·원격 요청은 없습니다. main gateway는 필드와 길이를 검증하고 추가 필드·URL·명령·헤더를 거부합니다. 범용 실행 API는 없습니다. API Key는 main의 비공개 adapter 설정과 OS 암호화 저장에만 유지하며 Planner·단계 문맥·공개 응답·renderer 저장소·번들로 보내지 않습니다. 기존 Connections의 password 입력은 저장 직후 지우는 write-only 경로를 유지합니다.

현재 제한: OpenAI-compatible과 Claude 각각 연결 하나, Windows OS 사용자에 묶인 로컬 암호화 저장, 텍스트 비스트리밍 호출입니다. Auto의 2~5단계 순차/명시적 의존성 병렬 실행, 단일 AI, 두 Provider의 수동 협업 및 세 모드의 실행 중지를 지원합니다. 성능·가격·지연 기반 ranking, 범용 DAG 편집기·무제한 병렬·Single/Manual 병렬 실행 및 자동 재시도·반복 개선은 없습니다. 여러 프로필·계정, credential 동기화·공유, OAuth, 다른 OS의 앱 내 키 저장은 지원하지 않습니다. 연결 확인은 마지막 요청 시점의 결과이며 이후 상태를 자동 감시하지 않습니다. `max_completion_tokens` 미지원 서버에는 연결 확인이 실패할 수 있고 자동 호환 fallback은 없습니다. 중지한 실행의 재개와 스트리밍은 없습니다. 기존 Single/Manual의 IPC context 제한(이전 결과 각각 100,000자·합계 200,000자)은 유지하며 Auto에는 위의 더 작은 output/context 상한을 적용합니다.

## 21차 런타임 안정성 검증 (2026-10-15)

20차 development Auto 로그의 `Renderer console error.`는 당시 원문·stack이 저장되지 않아 원인을 확정할 수 없었습니다. Auto를 개발 5회·프로덕션 2회 반복했으나 재현되지 않았습니다. 재발 조사용으로 `scripts/auto-smoke.mjs`의 **로컬 fixture 실행만** console 원문/위치/stack, pageerror, renderer 네트워크 실패·crash와 시나리오 위치를 `artifacts/auto-<mode>-diagnostics.json`에 기록합니다. 가짜 키·테스트 요청은 가리고, 외부 `--live` 실행에는 상세 진단을 기록하지 않습니다. 기존 실패 판정은 유지합니다. hook·취소·잠금·포트 관리에서는 수정이 필요한 원인을 확인하지 못해 실행 구조를 변경하지 않았습니다.

공식 [OpenAI Chat Completions](https://developers.openai.com/api/reference/resources/chat/subresources/completions/methods/create), [Claude Messages](https://platform.claude.com/docs/en/api/messages/create), [Claude 종료 사유](https://platform.claude.com/docs/en/build-with-claude/handling-stop-reasons)와 요청/응답을 대조했습니다. OpenAI는 `/chat/completions`와 Bearer 인증, Claude는 고정 `/v1/messages`와 `x-api-key`·`anthropic-version: 2023-06-01`을 사용하는 기존 비스트리밍 텍스트 범위를 유지합니다. Model은 사용자가 지정하며 계정의 모델 접근 권한까지 이 검토가 보장하지 않습니다. Claude 작업 출력 상한은 2,048토큰, 연결 확인은 두 Adapter 모두 16토큰입니다. OpenAI 일반 작업에는 현재 별도 출력 토큰 상한을 전송하지 않습니다. 요청 timeout은 작업 60초·연결 확인 15초이며 원격 오류 본문은 공개하지 않습니다.

재현된 별도 결함은 **HTTP 200의 잘린 답변을 완료로 표시하는 것**이었습니다. OpenAI의 명시적 `finish_reason`은 `stop`, Claude의 명시적 `stop_reason`은 `end_turn`/`stop_sequence`만 작업 완료로 인정합니다. 토큰 상한·필터·tool 호출·중단·거부 등 다른 사유는 `EXECUTION_FAILED`로 처리해 Step/Loop를 실패시키고 Final Result를 만들지 않습니다. 새 유료 재시도는 없습니다. 기존 호환 서버의 종료 필드 생략과 짧은 연결 확인의 토큰 상한 예외는 유지합니다. 회귀 테스트 13개 중 수정 전 11개가 실패했고 수정 후 전체 통과했습니다.

- 전체 테스트 **546/546**, typecheck/build 통과. 기존 실행 엔진·UI·IPC·credential 저장 구조는 유지했습니다.
- 숨긴 실제 Electron에서 16개 검증 묶음을 개발/프로덕션 각각 1회, 그중 실행·취소·첨부 중심 11개 묶음을 각각 한 번 더 실행한 **54회 + Auto 원인 조사 3회 = 57회, 실패 0회**입니다. Auto/Single/Manual, Recovery/Retry/Fallback/Parallel/Cancellation, Connections, TXT/PDF/Preview, History/Search/Re-save/Export를 포함합니다. Auto 7회는 총 399회 로컬 HTTP 요청이며 오류 진단은 모두 비어 있었습니다. 회귀 묶음의 파일 대화상자는 선택 결과를 대체합니다.
- 별도의 실제 Windows 화면 제어에서는 격리된 TXT 선택창에서 경로 입력→열기→미리보기→Single Mock 5단계 완료→Markdown 저장→동일 테스트 파일 덮어쓰기 확인까지 성공했습니다. 최초 입력 대상 인식 오류 후 키보드 입력/단축키로 재시도했습니다. 저장 결과는 423바이트 UTF-8이며 덮어쓰기 후 내용 해시 일치·수정 시각 갱신을 확인했습니다. 테스트 앱은 종료했습니다. PDF 직접 선택·네이티브 취소/거절 조합 전체를 검증한 것은 아닙니다.
- 확인한 OpenAI/Claude 환경 키와 기본 저장 설정 파일은 없었고 유료 호출 승인도 없었습니다. 외부 Single/Manual/Auto/첨부 E2E는 모두 **SKIP**이며 외부 Provider 요청은 0회입니다. 실제 서비스·모델별 동작은 미검증입니다. 키가 있더라도 실제 호출은 범위와 비용에 대한 명시적 승인 후 수행합니다.

## 22차 Official Codex CLI Integration v0.1 (2026-10-23)

기존 Mock·OpenAI-compatible API·Claude API와 함께 **Codex CLI 개인 로컬 개발용 연결**을 추가했습니다. 기존 실행 엔진, Planner, API 설정 저장, preload/IPC를 유지하며 새 범용 명령 실행 API는 없습니다. CLI 경로는 기본 비활성이고 패키징된 앱에서는 활성화할 수 없습니다. 개발용 Single AI의 공개 가능한 텍스트 한 건만 지원하며 Auto·Manual·Fallback·첨부에는 참여하지 않습니다.

### 설치와 활성화

현재 검증 범위는 Windows x64, 사용자 npm 기본 전역 위치의 공식 `@openai/codex` **0.179.0 이상**입니다. 다른 설치 경로와 이전 버전은 자동 실행하지 않습니다. 패키지 메타데이터, 네이티브 실행 파일의 실제 경로, Windows Authenticode 서명과 OpenAI 서명자를 확인합니다. PATH의 `.cmd`/`.ps1`, 앱 번들에 있는 다른 실행 파일, 사용자가 입력한 경로로 우회하지 않습니다. 앱이 CLI를 설치하거나 업데이트하지 않습니다.

설치가 필요한 경우 사용자가 공식 [Codex CLI 안내](https://learn.chatgpt.com/docs/cli)에 따라 설치하고 `codex login`으로 직접 ChatGPT 로그인합니다. 이 구현 버전의 npm 설치 명령은 `npm install -g @openai/codex@0.179.0`입니다. 기존 설치를 자동으로 변경하지 마세요. 앱은 `--version`, `exec --help`, 고정 옵션의 `--help`, `app-server --help`, 아래의 무생성 엄격 설정 검사, `login status`로 설치·옵션·설정·인증 상태를 확인합니다. API 키 로그인은 이 연결에서 거부합니다.

```powershell
$env:SEOHOKIM_LOOP_CODEX_LOCAL = '1'
npm.cmd run dev
```

Connections의 Codex CLI 카드에서 버전·확인 시각·상태를 확인한 뒤, Loop의 **단일 AI → Codex CLI**를 선택합니다. Start Loop를 눌러야 AI 작업이 시작됩니다. 새로고침은 모델을 호출하지 않습니다. 사용 후에는 `Remove-Item Env:SEOHOKIM_LOOP_CODEX_LOCAL`로 현재 셸의 활성화를 해제할 수 있습니다. `npm.cmd start`의 로컬 빌드도 패키징된 판매용 앱은 아니며 동일한 명시적 활성화 조건을 따릅니다.

### 실행·인증 경계

- 기존 `AIProvider.execute()` 계약과 `IpcProvider → preload → main Registry`를 사용합니다. Registry의 선택적 `singleOnly`와 공개 `localCli` 상태만 추가했습니다. Loop domain/LoopService에 Codex 분기를 넣지 않았습니다.
- main의 `electron/providers/codex-cli.ts`가 공식 네이티브 CLI를 `shell: false`, `windowsHide: true`로 실행합니다. 고정 `exec --json --ephemeral --ignore-user-config --ignore-rules --strict-config --sandbox read-only --skip-git-repo-check` 옵션을 사용하고, 사용자 요청·문맥은 명령 인자가 아닌 stdin에 전달합니다.
- 승인 정책은 `never`이며 shell/unified exec, apps, computer use, multi-agent, plugins/hooks, image, skills 자동 탐색·설치, web search와 MCP 설정을 제한합니다. 파일을 첨부하거나 복사하지 않고 매 실행마다 만든 OS 임시 디렉터리만 작업공간으로 사용합니다. 사용자 프로젝트를 cwd로 사용하지 않습니다. **읽기 전용 sandbox와 임시 cwd는 모든 파일 읽기를 차단하는 OS 보안 경계가 아닙니다.** 이 단계는 민감한 자료를 다루는 범용 에이전트가 아닙니다.
- 공식 CLI가 자기 인증 저장소를 관리합니다. 앱은 `auth.json`, access/refresh token, 쿠키를 읽거나 복사하지 않습니다. CLI 자식 환경은 기본 Windows/공식 CLI 홈 변수만 허용하고 API 키·프록시·Node hooks·Provider URL 덮어쓰기를 넘기지 않습니다. renderer에는 고정 상태·버전·시각·최종 텍스트만 전달합니다. CLI 경로, raw stdout/stderr, 인증 원문, stack은 전달하지 않습니다. 기존 API Provider의 암호화 저장은 별도로 유지합니다.
- JSONL의 thread/turn 순서, 완료된 텍스트 item, `turn.completed`, 정상 종료 코드를 모두 확인해야 완료입니다. 알 수 없는 이벤트·tool 이벤트·빈 결과·잘린 출력·오류는 완료로 처리하지 않습니다. 출력은 stdout 1 MiB/stderr 64 KiB, 최종 텍스트 100,000자로 제한합니다.
- 실행은 하나만 허용하고 모델 실행은 60초 제한입니다. 취소·timeout·출력 초과 시 앱이 생성한 PID의 프로세스 트리만 종료하고 실제 close를 기다립니다. 전체 `codex.exe`를 종료하지 않습니다. 종료 실패 시 재실행을 막고 앱 재시작을 요구합니다. 앱 종료는 실행 및 상태 확인 프로세스의 중단·정리도 기다립니다.
- 앱은 CLI 작업을 자동 재시도하거나 API 방식으로 전환하지 않습니다. **CLI 내부 통신 재시도는 CLI가 관리합니다.** 0.160.1은 기본 `openai` Provider 설정 덮어쓰기를 금지하므로 내부 재시도 횟수를 0으로 강제하지 않습니다. CLI 실행 1회가 네트워크 요청 1회를 보장하지 않습니다. 사용자 설정은 실행 시 무시하며 모델은 CLI 기본값을 사용합니다.

### 공식 지원·사용량·상용화 검토

[ChatGPT 플랜의 Codex 안내](https://help.openai.com/en/articles/11369540-using-codex-with-your-chatgpt-plan)에 따라 공식 CLI의 ChatGPT 로그인은 해당 계정 플랜의 사용량/크레딧 조건을 따릅니다. API 키 경로와 별개이며 무제한·무료 실행을 의미하지 않습니다. 로그인 성공만으로 현재 잔여량·특정 모델 접근·실행 성공을 보장하지 않습니다. 이 앱은 계정의 실제 청구 내역을 조회하지 않습니다. [비대화형 실행](https://learn.chatgpt.com/docs/non-interactive-mode)과 [Windows sandbox](https://learn.chatgpt.com/docs/windows/windows-sandbox) 문서를 참고했습니다.

별도의 공식 [Sign in with ChatGPT 개요](https://developers.openai.com/cookbook/articles/sign-in-with-chatgpt), [개인/오픈소스 token-sharing 안내](https://developers.openai.com/siwc/token-sharing-open-source), [preview 제한](https://developers.openai.com/siwc/token-sharing-open-source/preview-limitations), [Codex app-server 연동](https://developers.openai.com/siwc/token-sharing-open-source/codex-app-server)도 검토했습니다. 개인 로컬·오픈소스에 설명된 경로와 유료/원격 호스팅 제품의 허용 범위는 다릅니다. 정식 SIWC는 앱 자체 OAuth와 동의·클라이언트 식별·토큰 갱신 책임 및 preview API 제한을 따르며 기존 CLI 인증 파일을 추출하는 방식이 아닙니다. 이번에는 SIWC OAuth/app-server를 구현하지 않았습니다.

현재 검토는 CLI 로그인을 상용 앱에서 자유롭게 재판매할 수 있다는 허가가 아닙니다. 판매용 통합은 [공식 문의/승인 경로](https://openai.com/form/sign-in-with-chatgpt-interest/)를 통해 해당 제품의 허용 범위와 조건을 확인해야 합니다. SeohoKim Loop의 상용 승인 여부는 **미확인**이며 패키징된 앱의 이 연결은 비활성입니다.

### 검증과 현재 한계

실제 환경에서 공식 서명된 CLI **0.160.1**, ChatGPT 로그인 상태를 확인했습니다. 사용자 별도 승인 후 숨긴 Electron Single AI에서 `다음 단어만 출력하세요: LOOP_OK`를 **CLI exec 1회** 시도했지만 `EXECUTION_FAILED`로 끝났고 최종 결과는 생성되지 않았습니다. 이후 모델을 호출하지 않는 설정 검사에서 금지된 기본 Provider 재시도 설정 덮어쓰기가 거부되는 것을 재현했습니다. 해당 옵션을 제거한 뒤 설정 검사·버전·로그인 확인은 통과했습니다. 수정 후 실제 모델 요청은 재전송하지 않았으므로 **실제 생성 성공과 계정 사용량은 미검증**입니다. API 키를 사용하거나 API 과금 경로로 전환하지 않았으며 청구 내역 자체를 확인한 것은 아닙니다.

자동 테스트는 가짜 CLI/가짜 키/로컬 HTTP만 사용합니다. 기본 `npm.cmd test`에 CLI 설치/상태/고정 인자/stdin/환경/JSONL/오류/취소/timeout/실제 프로세스 종료/타 세션 보존/Registry/Single 통합 검증을 포함합니다. 기존 546개와 신규 35개, **581/581 통과**, typecheck/build 통과입니다. 숨긴 실제 Electron의 17개 검증 묶음을 개발/프로덕션에서 각각 실행하여 **34개 모두 통과**했고 최종 보완 후 CLI 묶음 두 개도 다시 통과했습니다. 최소 창은 처음부터 860×640으로 요청해 Windows 반올림 후 실제 861×642 viewport와 카드 가독성을 확인했습니다.

`npm.cmd run test:codex`는 숨긴 실제 Electron에서 가짜 CLI의 결과·실패·취소·History·Markdown 저장·Auto/Manual 제외를 검사합니다. 개발 모드는 빌드 후 `node scripts/codex-cli-smoke.mjs --dev --background`입니다. 파일 저장 대화상자는 테스트 선택 결과로 대체하며, 사용자 설정·파일은 사용하지 않습니다.

실제 smoke는 자동 테스트와 분리되어 있습니다. **플랜 사용량 또는 크레딧 소비에 대해 한 건의 별도 승인을 받은 경우에만** `npm.cmd run smoke:codex -- --approved-one-request`를 실행합니다. 승인 플래그가 없으면 SKIP입니다. 고정된 LOOP_OK 요청을 한 번 시작하고 두 번째 CLI exec는 차단합니다. 앱 차원의 실패 재시도는 없습니다. 로그에는 실행 횟수·고정 결과 코드만 기록합니다. 위의 기존 승인은 이미 한 번 사용했으므로 재검증에는 새 승인이 필요합니다.

현재 제한은 Windows x64/지정 버전·설치 위치, 개인 개발용 텍스트 Single, CLI 기본 모델, 비스트리밍 결과입니다. CLI 내부 진단을 고정 코드로 분류하므로 알 수 없는 오류는 일반 실행 실패가 됩니다. 실제 모델 정상 출력, 다른 CLI 버전/설치 방식, Auto/Manual 배정, 첨부, 다른 CLI, OAuth, 상용 배포는 검증·지원 범위에 포함하지 않습니다.

### 22차 설정 호환성 수정 (2026-10-23)

후속 실제 E2E 시도는 종료 코드 1, stdout/JSONL 0개로 실패했습니다. 이번 수정에서는 **실제 모델 생성 및 외부 유료 API 요청을 전혀 수행하지 않습니다.** 이전 요청의 승인을 재사용하지 않습니다.

원인은 Adapter의 실행별 `-c tools.view_image=false`입니다. 현재 [공식 설정 참고](https://developers.openai.com/codex/config-reference)에는 `tools.view_image`가 boolean으로 설명되어 있지만, 설치된 **0.160.1의 strict config parser는 해당 키를 unknown configuration field로 거부**합니다. 빈 임시 CLI 홈에서 해당 키 하나만 넣어도 실패하고, 기존 전체 오버라이드에서도 실패하며, 그 키만 제거하면 같은 검사에서 종료 코드 0을 확인했습니다. 값은 원래부터 boolean이었으므로 문자열 타입 오류나 사용자/프로젝트 설정 충돌로 보지 않습니다. 모든 CLI 버전에서 지원되지 않는 키라고 일반화하지 않습니다.

`C:\Users\user\.codex\config.toml`은 존재하며 관련 사용자 기본값은 `model="gpt-6-astra"`, `model_reasoning_effort="high"`입니다. 문제 키는 없었고 `C:\Projects\seohokim-loop\.codex\config.toml`은 없었습니다. 사용자 설정 파일은 읽기 전용으로 필요한 항목과 변경 전후 해시만 비교했으며 내용·로그인·세션·설치 버전을 변경하지 않았습니다. 인증 파일은 열거나 복사하지 않았습니다.

[공식 우선순위](https://developers.openai.com/codex/config-basic)는 CLI 오버라이드, 신뢰된 프로젝트 설정, 선택한 profile, 사용자 설정, 관리 기본값, 시스템 설정, 내장 기본값 순서이며 관리 요구사항은 별도로 적용됩니다. 이 Adapter는 기존처럼 `--ignore-user-config`, profile 미지정, 격리된 임시 cwd를 사용하므로 사용자의 모델·추론 기본값을 덮어쓰거나 프로젝트 설정을 수정하지 않습니다. `CODEX_HOME`은 공식 로그인 확인/실행에는 원래 환경을 유지하며, 아래 설정 검사 자식에만 빈 임시 홈을 지정합니다.

수정은 문제 키 제거와 사전 검사·안전한 오류 분류에 한정합니다. 기존 `features.view_image=false`는 유지했고 실제 `features list`에서 비활성 상태를 확인했습니다. read-only, approval never, 도구 제한, timeout/cancellation, Provider 계약 및 기존 API 경로도 유지합니다.

`--help`만으로는 설정 파일 파싱을 검증할 수 없었습니다. 이제 같은 고정 오버라이드를 **`app-server --stdio --strict-config`**에 전달하고, 빈 임시 `CODEX_HOME`에서 stdin을 즉시 EOF로 닫아 parser만 검증합니다. prompt, initialize, thread/turn RPC를 보내지 않으며 서버 포트도 열지 않습니다. 기존 CLI 자격증명을 이 검사 홈으로 복사하지 않습니다. 검사 프로세스에는 10초 제한과 기존 소유 프로세스 종료 처리를 적용하고 임시 홈을 제거합니다. [공식 CLI 참고](https://developers.openai.com/codex/cli/reference)의 strict-config 설명과 설치된 CLI help를 대조했습니다. 이 검사는 Adapter 설정 호환성을 확인하며 실제 계정의 모델 접근·생성 성공·모든 관리 정책 적용까지 증명하지 않습니다.

설정 오류는 `CLI_CONFIG_INVALID`와 “Codex 설정을 확인할 수 없습니다.”로 전달하고 옵션 오류는 `CLI_OPTIONS_INVALID`, 버전 불일치는 `CLI_UNSUPPORTED`로 구분합니다. stdout/JSONL이 비었다는 이유만으로 설정 오류로 판정하지 않습니다. 설정을 고친 뒤 새로고침하면 `ready`로 회복하되 과거 실행 실패 기록은 유지합니다. 원문 stderr·설정·경로·인증정보는 renderer에 전달하지 않습니다.

기존 581개 테스트에 설정 검사·격리/보존·실행 차단·오류 복구 검증 7개를 추가해 **588/588 통과**, typecheck/build 통과입니다. Fake CLI는 잘못된 설정과 옵션, 일반 종료 코드 1, 정상 JSONL 및 취소를 재현합니다. `npm test`와 `test:codex`는 실제 Codex 모델을 실행하지 않으며, 별도 승인용 `smoke:codex`는 이번 작업에서 실행하지 않습니다.

숨긴 Electron에서 개발/프로덕션 각각 17개 회귀 묶음, **34개 모두 통과**했습니다. 별도로 두 모드에서 실제 공식 CLI의 엄격 설정 오류를 재현하고 수정된 인수로 새로고침하여 로그인 확인·정상 상태 복구를 검사했습니다. 이 두 Desktop 검사는 생성 명령을 차단하고 prompt/RPC를 보내지 않았습니다. 최소 창의 실제 861×642 렌더링도 확인했습니다. 실제 모델 E2E 성공을 의미하지 않으며 후속 생성 검증에는 새로운 명시적 승인이 필요합니다.

## 23차 Local Ollama Provider v0.1

기존 Mock, OpenAI-compatible, Claude, Codex CLI와 함께 **로컬 AI (Ollama)** 카드를 제공합니다. `AIProvider` → Registry/Runtime → 기존 Single AI 실행 경로를 사용하며 LoopService와 AutoRouter는 변경하지 않습니다. 이번 Ollama 연결은 첨부 없는 Single AI 텍스트 실행만 지원하며 Auto/Manual/Retry/Fallback 후보에는 포함하지 않습니다.

### Windows 준비와 사용

[공식 Windows 안내](https://docs.ollama.com/windows)에 따라 Windows 10 22H2 이상에서 공식 Ollama 설치 프로그램을 사용합니다. 설치 공간 외에 모델별로 수 GB 이상의 디스크와 충분한 RAM/VRAM이 필요할 수 있습니다. **앱은 설치·서버 시작·모델 다운로드·삭제를 수행하지 않습니다.** 설치나 다운로드 전 PC 사양과 여유 공간, 선택 모델의 배포 페이지 및 사용 라이선스를 확인하고 별도로 결정해야 합니다. 로컬 모델의 성능을 외부 대형 모델과 동등하다고 보장하지 않습니다.

Ollama와 사용할 로컬 텍스트 모델이 준비되면 서버를 실행하고 앱의 **Connections → 로컬 AI (Ollama) → 연결 확인 → 모델 선택 → 모델 선택 저장** 순서로 진행합니다. 그다음 Loop에서 **Single AI → 로컬 AI (Ollama)**를 선택하여 요청을 실행합니다. 정상 응답은 기존 Final Result와 History에 저장됩니다. 개발 실행은 기존 `npm.cmd run dev`, 프로덕션 실행은 `npm.cmd start`를 사용합니다.

설치 표시는 기본 Windows 설치 경로의 파일 존재 여부이며 서명 인증이나 사용자 지정 설치 검색은 아닙니다. 서버 상태는 별도로 조회합니다. 기본 경로에 파일이 없어도 지원하는 로컬 서버가 응답하면 사용할 수 있습니다. 서버 중지, 모델 없음, 모델 선택 필요, 사용 가능, 확인 실패를 구분합니다. 선택한 모델 ID와 설정 버전만 앱 userData의 `ollama-local.json`에 저장하며 기존 암호화 Credential Store와 인증 정보를 변경하지 않습니다. 재시작 때 설치 목록과 다시 대조하고 삭제된 모델을 자동 대체하지 않습니다.

### 지원 API와 보안 경계

Electron main의 전용 직접 HTTP 연결(환경 프록시 제외)로 고정된 `http://127.0.0.1:11434`의 `/api/version`, [`/api/tags`](https://docs.ollama.com/api/tags), `/api/show`만 사용해 연결과 모델을 검사합니다. 조회·선택은 생성을 실행하지 않습니다. 실행 직전에도 설치 목록과 모델 메타데이터를 검사한 뒤 [`POST /api/chat`](https://docs.ollama.com/api/chat)에 `model`, `messages`, `stream: false`, `options.num_predict: 4096`을 전달합니다. Provider-neutral 요청을 Adapter 내부에서 변환하며 도구 실행은 요청하지 않습니다.

Cloud 이름뿐 아니라 목록/상세의 `remote_host`, `remote_model`을 검사하여 Cloud 별칭도 제외합니다. 로컬 GGUF 메타데이터와 `completion` capability가 확인된 모델만 표시합니다. 외부 서버·임의 URL·redirect·모델 다운로드 API·API 키·쿠키·클라우드 fallback은 지원하지 않습니다. renderer에는 모델 ID 선택용 IPC 하나만 추가하며 기존 송신 프레임 검증, contextIsolation, Node 비활성화, CSP를 유지합니다. 출력은 텍스트로만 표시하고 생성된 명령을 실행하지 않습니다. 오류 원문과 stack은 공개하지 않습니다.

이는 공식 API 스키마 검사이며 동일 포트를 차지한 악성 로컬 프로그램의 신원을 암호학적으로 증명하지는 않습니다. 신뢰할 수 있는 공식 Ollama 서버를 사용해야 합니다. 서버 전체의 Cloud 기능도 막으려면 [공식 FAQ](https://docs.ollama.com/faq)의 `OLLAMA_NO_CLOUD=1` 설정과 서버 재시작 안내를 참고하세요. 앱이 사용자 서버 설정을 대신 변경하지 않습니다.

이 로컬 연결에는 별도 외부 API 요금이나 OpenAI/Claude 키가 필요하지 않습니다. CPU/GPU·메모리·전력은 사용하며 다운로드 비용과 모델 라이선스 조건은 별도입니다. [공식 로컬 API와 Cloud API 구분](https://docs.ollama.com/api/introduction)을 따르며 Ollama Cloud는 이번 범위 밖입니다.

### 완료·취소와 현재 제한

선택 모델과 일치하는 assistant 텍스트, `done: true`, `done_reason: "stop"`을 모두 확인해야 완료합니다. 빈 출력·잘린 출력·도구 요청·오류 응답은 실패하며 재시도하지 않습니다. 메타데이터 확인은 8초, 생성 경로는 120초, HTTP 본문은 2 MB, 최종 텍스트는 100,000자, 목록은 50개까지로 제한합니다. 느린 모델의 첫 로딩은 timeout될 수 있습니다. 작업 중지는 HTTP 요청을 Abort하고 Loop를 cancelled로 유지하며 늦은 결과를 저장하지 않습니다. 서버 프로세스를 종료하거나 다른 세션을 건드리지 않습니다. HTTP 중단 이후 서버의 실제 연산 종료 시점은 Ollama 구현에 달려 있습니다.

스트리밍, 첨부, Auto/Manual 배정, 모델 설치/삭제, 임의 주소, Cloud, 동시 Ollama 실행은 지원하지 않습니다. 연결 상태는 마지막 확인 시점 기준이며 자동 감시하지 않습니다.

### 로컬 검증

`npm.cmd test`는 가짜 fetch/소유한 로컬 서버를 사용합니다. `npm.cmd run test:ollama`는 숨긴 프로덕션 Electron에서 가짜 Ollama 서버로 모델 선택·재시작 복원·Single 완료·Final Result·History 저장/재조회·HTTP 실패·잘린 출력·timeout·취소를 검사합니다. 개발 모드는 빌드 후 `node scripts/ollama-smoke.mjs --dev --background`입니다. 테스트 전용 주입은 main 실행 harness에만 있고 제품 설정에서는 주소나 fetch를 바꿀 수 없습니다. 실제 Ollama나 외부 AI를 호출하지 않고 사용자 설정·History 대신 임시 프로필을 사용합니다.

이번 PC에서는 기본 설치 경로/PATH의 Ollama를 찾지 못했고 기본 로컬 서버도 응답하지 않았습니다. 자동 설치나 다운로드를 수행하지 않았으며 **실제 로컬 모델 E2E는 미검증**입니다. 후속 실사용 검증은 사용자가 설치와 모델 준비를 승인한 뒤 Connections에서 모델을 선택하고 짧은 Single 요청 한 건의 Final Result/History를 확인합니다.

23차 검증은 기존 637개와 신규 48개, **685/685 테스트 통과**입니다. Typecheck/Build와 숨긴 개발/프로덕션 Desktop 각각 18개 묶음(총 36개)이 통과했습니다. Ollama 가짜 로컬 서버의 결과·History 재조회·취소·timeout, 최소 창 카드 배치와 CSP 차단을 확인했고 기존 Codex는 Fake CLI로 회귀 검증했습니다. 외부 AI 모델 생성 요청은 0회입니다.

## 24차 실제 로컬 Ollama E2E (2026-10-23)

설치와 다운로드에 대한 별도 사용자 승인을 받아 공식 서명이 유효한 **Ollama Windows 0.40.8**을 설치했습니다. 다운로드한 모델은 **`qwen3:4b-instruct-2507-q4_K_M` 하나**이며, 실제 API에 표시된 크기는 2,497,293,803바이트, GGUF/Q4_K_M입니다. 다른 모델·프로그램·GPU 드라이버를 설치하거나 기존 프로그램을 종료하지 않았습니다.

사용자 환경의 `OLLAMA_NO_CLOUD=1`, `OLLAMA_HOST=127.0.0.1:11434`를 설정했습니다. 실행 서버 로그의 Cloud 비활성화와 실제 loopback 바인딩을 확인했습니다. 모델 다운로드는 공식 모델 배포망을 사용하지만 생성 요청은 로컬 서버로만 보냅니다. API 키·Ollama Cloud·외부 유료 AI 요청은 사용하지 않았습니다.

RTX 5070 Ti에 모델이 **100% GPU**, 4,096 context, 약 3.18 GB 적재된 것을 `/api/ps`와 CLI로 확인했습니다. 첫 직접 생성은 초기 로딩을 포함해 약 33.70초(서버 보고 로딩 약 18.95초), 로딩된 모델의 후속 직접 생성은 약 0.28초였습니다. 앱의 짧은 LOOP_OK 실행은 약 0.19초, 한국어 3문장 실행은 약 0.92초였습니다. 이 값은 이 PC의 짧은 테스트 관측값이며 일반 성능 벤치마크나 긴 문서 처리 속도를 보장하지 않습니다.

실제 경로는 숨긴 프로덕션 Electron의 Connections → 모델 선택 → Single AI → 기존 IPC/Adapter → 실제 Ollama 응답 → completed → Final Result → 암호화 History였습니다. `LOOP_OK`가 정확히 표시됐고 한국어 요청에도 완결된 세 항목이 생성됐습니다. 한국어 내용은 수요 예측·ABC 분석·재고 회전율을 다뤘으나 전문적 정확성이나 다른 AI와 동등한 품질을 검증한 것은 아닙니다. 완료된 기록 두 개의 파일에 요청/결과 평문이 없는지 확인하고, 실제 앱 재시작 후 모델 선택과 동일한 History 상세 결과를 복원했습니다. 사용자 기록 대신 임시 프로필을 사용했으며 검증 후 정리했습니다.

긴 숫자 출력 요청 중 작업 중지를 눌러 실제 HTTP의 AbortSignal, `ABORT_ERR`, 미완료 응답과 연결 종료를 확인했습니다. Loop는 cancelled이고 Final Result가 없으며 완료 History가 추가되지 않았습니다. 서버 전체나 다른 요청을 종료하지 않았습니다. 첫 검증 harness가 취소에도 완료 History 저장을 기다려 실패했으나, 기존 완료 기록 전용 정책에 맞게 **검증 조건만 수정**했습니다. 제품 코드 변경 없이 재검증이 통과했습니다. 두 차례 합계 로컬 생성 요청은 8회(그중 취소 2회)이며 외부 AI 생성 요청은 0회입니다.

2초 간격 자원 관측에서 전체 GPU 메모리 최대 5,432 MiB, GPU 사용률 최대 99%, CPU 최대 27%, 가용 RAM 최소 36.81 GiB였습니다. 짧은 순간 최대치를 모두 포착하는 측정은 아니며 GPU 메모리는 다른 앱 사용량을 포함합니다. 메모리 보호 중단 조건에는 도달하지 않았습니다.

`scripts/ollama-live-smoke.mjs`는 설치된 위 모델에 한정한 수동 승인용 검증입니다. 설치·다운로드는 하지 않고 가짜 응답도 주입하지 않습니다. HTTP 관찰과 외부 목적지 차단만 추가하고 제품 Adapter/Loop/History 경로는 그대로 사용합니다. 명시적 실행 승인 후 `node scripts/ollama-live-smoke.mjs --approved-local --background`로 실행합니다. 한 실행당 직접 생성 1회와 앱 생성 최대 3회(취소 포함)를 검사하며 앱 재시작은 추가 생성을 하지 않아야 합니다. 기본 `npm test`와 오프라인 smoke에는 포함되지 않습니다. `--dev`는 별도 개발 모드 선택 옵션이며 이번 실제 모델 E2E는 프로덕션 모드로 검증했습니다.

기존 전체 테스트 **685/685**, Typecheck/Build, 개발/프로덕션 각각 18개 Desktop 회귀(총 **36/36**)가 통과했습니다. 회귀의 Codex·API 생성은 Fake CLI/로컬 가짜 서버를 사용했으며 실제 외부 모델을 호출하지 않았습니다. Auto/Manual, Planner Recovery, Retry/Fallback, Parallel, Cancellation, Connections, 첨부/PDF, History/재저장/검색, Export 경로를 유지했습니다. 이번 저장소 변경은 이 문서와 승인용 실제 검증 스크립트뿐입니다.

## 25차 로컬 모델 정보와 Auto 역할 자격

기존 Provider Registry·AutoRouter를 확장했으며 Ollama의 `singleOnly` 제한은 유지합니다. Single AI는 이전과 같이 사용할 수 있습니다. Connections에는 모델 사양, 실행 가능 여부, **Auto 참여: 추가 검증 필요**, 검증된 Auto 역할을 표시합니다. 실행 성공과 역할별 품질은 별개입니다.

`TechnicalModel`은 Provider ID·실제 Model ID·전체 SHA-256 digest·Ollama 버전으로 모델을 식별합니다. [공식 목록 API](https://docs.ollama.com/api/tags)와 설치 버전의 [상세 응답 정의](https://github.com/ollama/ollama/blob/v0.40.8/api/types.go)를 기준으로 `/api/version`, `/api/tags`, `/api/show`만 조회합니다. 필요한 필드만 허용하고 누락된 선택 정보는 미확인으로 남깁니다. 형식이 잘못된 정보는 거부합니다. 프롬프트·템플릿·로컬 경로·라이선스 원문은 renderer로 보내지 않습니다. 라이선스는 응답 존재 여부만 제공하며 사용 허가 판정이 아닙니다.

실제 로컬 조회 결과는 Ollama **0.40.8**, `qwen3:4b-instruct-2507-q4_K_M`, **4.0B / Q4_K_M / GGUF**, digest `0edcdef34593eac1aa2be9c7d06c432dcf81945adca5eca2f27662c18f168ba0`입니다. 서버 선언 기능은 `completion`, `thinking`, `tools`이고 라이선스 텍스트가 존재했습니다. 선언된 context 값 **262,144**는 모델 메타데이터이며 현재 실행 context나 긴 문서 품질을 보장하지 않습니다. 24단계에서 관측한 실행 context는 4,096이었습니다. 앱은 계속 도구·이미지·첨부 없는 텍스트 실행만 제공합니다. 기능 선언으로 앱 기능이나 품질 점수를 자동 추가하지 않습니다.

`QualityEvaluation`은 모델 식별·정책 버전·기술 정보 서명·역할·검증 시점·증거 출처·항목별 결과만 담습니다. 상태는 `not_evaluated`, `verified`, `failed`, `stale`입니다. 실제 결과와 명시적 사람 검토가 없으면 합격하지 않습니다. Fake 결과는 항상 미검증입니다. 이번에는 새로운 평가 실행·저장 UI나 영구 평가 저장소를 만들지 않았고, 제품의 평가 목록은 비어 있습니다. 순수 판정 함수와 메모리 기록 형식만 준비했으며 Credential Store·기존 모델 선택 저장·History는 변경하지 않았습니다. 나중에 영구 저장을 추가할 때도 같은 손상/버전/식별 검사를 통과해야 합니다.

작은 평가 기준(`local-text-roles-v1`)은 다음과 같습니다. 모든 실제 평가는 별도 승인 후 동일 모델의 정상 완료 응답에 대해 수행해야 합니다.

| 역할 | 필요한 객관적 확인 | 별도의 사람 검토 |
| --- | --- | --- |
| 계획 `planning` | 정확한 LOOP_OK, 한국어 지시, 기존 `parseTaskPlan`의 2~5단계·Final·dependsOn 검증 | 원래 요청에 맞는 실행 가능한 계획인지 |
| 분석·정보 정리 `analyze` | 기본 텍스트·한국어·두 이전 결과를 이용한 정답 확인 | 입력 활용·비교·분석 근거·완결성 |
| 작성 `write` | 기본 텍스트·한국어·이전 결과 활용 | 요청에 맞는 내용·완결성 |
| 검토 `review` | 기본 텍스트·한국어·이전 결과 활용 | 검토 대상과 원래 요청에 근거한 구체적 피드백인지, 무조건 칭찬인지 |
| 개선 `improve` | 기본 텍스트·한국어·이전 결과 활용 | 앞선 피드백의 실제 반영 여부 |
| 최종 통합 `deliver` | 기본 텍스트·한국어·이전 결과 활용 | 필요한 결과를 통합하고 핵심 누락 없이 완결했는지 |

기본 정답 fixture는 `LOOP_OK`, `확인했습니다.`, 두 이전 값 17+23의 합계 40입니다. Context fixture의 두 값은 `previousOutputs`에만 전달하고 새 요청에는 넣지 않아야 합니다. 정답 일치·계획 파싱은 자동 판정할 수 있지만 Review·Synthesis·역할 적합성은 자동 합격시키지 않습니다. 이 기준은 작은 텍스트 과제용 최소 조건이며 긴 문서·복잡한 작업·반복 안정성의 보증이 아닙니다. 새 역할 enum을 나열하지 않고 기존 다섯 작업 역할에 Planner만 추가했습니다.

`roleEligibility`는 설정, 모델 설치·서버 가용성, 텍스트 기능, 해당 역할의 검증, 현재 모델/정책 일치, 기존 실행 제한, 제품 허용, 비용·동시성 조건을 모두 확인합니다. 하나라도 부족하면 제외합니다. 기존 API 연결의 configured/text 정책과 등록 순서·최소 배정 횟수·자기 검토 회피 규칙을 보존합니다. 모델 자격 정책은 공급자 이름과 무관한 선택적 확장입니다. Auto Planner, 단계 배정, Review 재배정, Fallback에 적용하며 마지막 단계는 원래 role 외에 최종 통합 자격도 요구합니다. 기존 Retry·Fallback 호출 횟수, Provider 슬롯과 병렬 실행 제한은 그대로 최종 적용됩니다.

모델 ID·digest·런타임 버전·기술 정보·평가 정책이 바뀌거나 평가 데이터가 손상되면 기존 증거는 `stale`로 판정합니다. 설치 모델이 사라지거나 서버가 중지되면 즉시 후보에서 제외합니다. 같은 버전·digest로 서버가 재시작되는 것만으로 증거를 삭제하지 않습니다. 현재 Ollama는 **Single 전용 + Auto 제품 허용 false + 평가 없음**을 모두 유지하므로 Planner/Reviewer/Fallback에 배정되지 않습니다. Qwen 이름·크기·양자화로 검증된 역할을 추측하지 않습니다.

24단계의 실제 로컬 실행·짧은 텍스트·기초 한국어·Single 결과·History·취소 성공은 과거 통합 증거로 유지합니다. 당시 기록을 새 정책의 전체 digest와 역할 평가에 자동 연결하지 않습니다. Planner JSON 품질, 복잡한 분석, 긴 문서, Review, 다중 AI 문맥, 반복 안정성, 복잡한 통합은 여전히 **미검증**입니다.

검증은 `npm test`, `npm run typecheck`, `npm run build`와 숨긴 개발/프로덕션 Desktop으로 수행합니다. `node scripts/ollama-smoke.mjs --background`는 가짜 로컬 응답으로 모델 변경, Auto 제외, Single 완료, Final Result, History 재시작 복원, 취소/timeout을 검사하며 `--dev`로 개발 모드를 선택합니다. **실제 메타데이터만** 확인하려면 빌드 후 `node scripts/ollama-metadata-smoke.mjs --background`를 사용합니다(`--dev` 가능). 이 스크립트는 현재 설치된 Qwen/Ollama 버전을 대상으로 임시 프로필을 사용하고 생성 endpoint를 전송 전에 차단합니다. 실제 생성 또는 새 모델 다운로드를 하지 않습니다.

25단계 결과: 기존 685개를 포함한 **738/738 테스트**, Typecheck/Build가 통과했습니다. 개발/프로덕션 각각 기존 18개 Desktop 회귀와 실제 메타데이터 전용 검사 1개, 총 **38/38**이 통과했고 최종 빌드의 가짜 Ollama 경로도 양쪽에서 다시 통과했습니다. Auto/Manual·Planner Recovery·Retry/Fallback·Parallel·Cancellation·Codex CLI·OpenAI/Claude·첨부/PDF·History·Export 회귀는 가짜 CLI/로컬 테스트 HTTP를 사용했습니다. 이번 단계의 실제 Ollama/Codex 생성과 외부 유료 API 요청은 **모두 0회**입니다. 실제 역할 품질을 새로 검증한 결과가 아닙니다.

## 다음 단계

26단계의 **1차 실행 전 확정안**은 [한국어 Writing 평가 계획](docs/qwen-writing-evaluation-v1.md)에 보존했습니다. 2026-10-24에는 별도 사용자 승인으로 동일 Prompt·검사 조건·전체 digest를 유지한 A~F 실제 로컬 평가를 각각 1회, 총 **6회** 실행했습니다. 추가 생성이나 재시도는 하지 않았습니다. [2차 실제 결과와 출력 전문](docs/qwen-writing-evaluation-results-v1.md)에서 정확한 Prompt, 원문 결과, 자동 검사와 사람 검토 대기 항목을 확인할 수 있습니다. 제품 코드·Auto 제한·Credential Store·사용자 History는 변경하지 않았습니다.

`node scripts/qwen-writing-evaluation.mjs`는 승인 대기 정보만 출력하며 생성하지 않습니다. 위 계획에 대한 명시적 승인을 받은 후에만 `--approved-six-local-writing`을 사용할 수 있습니다. 승인 플래그는 실제 사용자 동의를 대신하지 않습니다. 실행은 순차 최대 6회이고 실패 재시도·Fallback이 없으며, `artifacts/task26-writing-v1/approval-used.json`을 배타적으로 만들어 재실행을 막습니다. 이 파일을 지워 기존 승인을 재사용하지 마세요. 실행 결과는 같은 폴더의 `report.json`과 `review.md`에 저장합니다. 가상 평가 Prompt·Output 원문과 자동 검사, 응답 시간·공식 토큰 메타데이터·자원 관측을 담고 사람 검토는 pending으로 남깁니다. 이는 사용자 Loop History나 제품의 verified 기록이 아닙니다.

실행 중 Ctrl+C 또는 해당 평가 폴더에 `STOP` 파일을 만들면 현재 요청을 취소하고 다음 과제를 실행하지 않습니다. 5초 자원 관측과 요청 전 확인에서 메모리 여유 부족/측정 실패 시에도 중단합니다. 다른 앱이나 Ollama 서버 전체를 종료하지 않습니다. 응답 시간·토큰 필드는 [공식 chat 응답](https://docs.ollama.com/api/chat)에 있는 값만 기록하며, 미제공 수치는 추정하지 않습니다.

실제 평가 실행은 **6/6 completed**, 자동 조건 전체 통과는 **2/6(A·D)**, 세부 검사는 **41/46**입니다. B·E·F는 최소 분량에 미달했고, C는 한 문장 조건과 필수 표현을 지키지 못했습니다. A도 제공되지 않은 이유와 자기평가성 문구가 있어 사람 검토가 필요합니다. 실행 완료를 글쓰기 품질 합격으로 처리하지 않습니다. 평가 보고서의 Quality는 `failed`, 제품 Writing 역할은 계속 미검증이며 **사람 검토는 전부 pending/null**입니다. 실제 생성은 기존 Single 서비스/Provider 경로에서 수행하고 사용자 History와 분리해 보존했습니다. Desktop UI 회귀와 실제 생성 결과를 구별합니다.

2차 실행 후 전체 테스트 **761/761**, Typecheck/Build, 숨긴 개발/프로덕션 Desktop 각 **19/19(총 38/38)**가 통과했습니다. 회귀는 Fake CLI/로컬 가짜 응답 또는 생성 차단 메타데이터 조회만 사용했습니다. 실제 Codex·OpenAI·Claude·Ollama Cloud 생성은 **0회**입니다. 평가 프로세스와 임시 Desktop 프로필이 정리됐고, 모델의 정상 자동 메모리 해제도 확인했습니다. Ollama 서버와 다른 사용자 프로그램은 유지했습니다.

**다음 작업은 보존된 A~F 원문에 대한 사용자의 품질 검토를 기록하는 것**입니다. 결과 승인 없이 verified를 확정하거나 Single 전용 제한을 해제하지 않습니다. 이미 소비한 이번 실행 승인을 재사용하지 않습니다.

## 27차 Writing 실패 분석과 최소 검증 경계

[27단계 실패 분석 및 개선 설계](docs/qwen-writing-failure-analysis-v1.md)는 26단계 원문을 근거로 객관 조건과 사람 검토를 구분합니다. **추가 실제 모델 생성은 0회**이며 기존 **2/6·41/46** 결과와 사람 검토 Pending을 유지합니다. A의 미제공 목적·자기평가성 문구, B/E/F의 분량 미달, C의 형식 위반·문자열 단서 누락·부자연스러운 종결을 분리했습니다. D는 사실 기반 요약을 보존했고, F에서 사실 왜곡이 발견됐다고 주장하지 않습니다.

`src/application/writing-constraints.ts`에 Provider와 무관한 순수 측정·검증 함수를 추가했습니다. 명시된 분량·문자열·단순 형식 위반과 안내 문구만 반환하며 원문을 고치거나 추가 AI를 호출하지 않습니다. 문자열 누락은 의미 누락의 확정 판정이 아닙니다. 실행 엔진·UI·IPC·AutoRouter에 새 검증 단계를 연결하지 않았으며 Single 전용 제한과 Auto/Fallback 제외는 유지합니다.

기존 판정의 글자 수 계산은 확정 기준과 일치합니다. 다만 향후 CRLF·양끝 공백이 있는 응답에서 보고서의 `outputLength`와 판정 길이가 달라질 수 있어 동일한 계산으로 통일했습니다. 원문과 기존 보고서는 그대로 보존했습니다. 실제 기록을 바이트 단위로 복사한 `tests/fixtures/qwen-writing-v1.json`과 회귀 테스트로 Prompt·Digest·시간·출력·기존 판정·Pending 상태를 고정했습니다. 전체 **780/780 테스트**와 Typecheck/Build가 통과했습니다.

숨긴 개발/프로덕션 Desktop 회귀도 각각 **19/19(총 38/38)** 통과했습니다. Single·Codex CLI·Auto/Manual·Retry/Fallback·Parallel·Cancellation·첨부/PDF·History·Export 등을 가짜 응답으로 확인했고 실제 메타데이터 검사는 생성 endpoint를 차단했습니다. 원 계획·보고서·원본 JSON·검토본·승인 소비 기록의 작업 전후 해시가 일치합니다.

기존 A~F를 다시 사용해 모델 품질 향상을 주장하지 않습니다. 다음 개발 작업은 **별도의 미공개 Writing 평가 세트와 채점 기준을 사전 설계·동결하는 것**이며, 실제 생성은 별도 승인 전에는 하지 않습니다.

## 28차 에이전트 반복 v0.1

목표와 완료 기준을 한 번 입력하면 **지시 AI가 지시문 작성 → Claude Code 실행 → 보고 → 지시 AI 검토**를 자동으로 반복합니다. 설치된 앱과 개발 실행 모두에서 사용할 수 있습니다. 기존 Auto·Single·Manual 실행 경로는 바꾸지 않았습니다.

- 지시 AI는 Codex CLI(ChatGPT 로그인) 또는 Claude Code(Claude 로그인) 중에서 고릅니다. 도구가 없고 빈 임시 폴더에서 실행하며 `decision`(continue/done/ask_user), `reason`, `nextInstruction` JSON만 답합니다. 형식이 다르면 고쳐 쓰지 않고 중단합니다.
- 실행 AI는 Claude Code이며 폴더 선택창에서 고른 프로젝트에서만 실행합니다. **지시문마다 새 세션(`/clear`와 같은 상태)**으로 시작하고, 앱이 이전 회차의 지시·보고·사용자 답변을 짧게 압축해 함께 전달합니다. 압축에는 AI를 호출하지 않으며 세션 파일도 남기지 않습니다. 최대 반복은 기본 5회, 상한 10회입니다.
- 지시 AI에는 목표, 보고, 앱이 직접 읽은 `git status` 파일 목록이 전달됩니다. 보고는 `untrusted` 데이터로 분리합니다. 파일 내용이나 diff를 앱이 따로 전송하지는 않지만 보고에 코드가 인용될 수 있습니다.

**구독 계정**: 화면에서 두 계정의 연결 상태를 확인하고 로그인합니다. 로그인은 공식 CLI(`claude auth login --claudeai`, `codex login`)가 브라우저에서 처리하며, 앱은 비밀번호·토큰을 읽거나 저장하지 않습니다.

**설정과 토큰**: 지시 AI와 실행 AI의 모델과 추론 강도, 회차당 제한 시간(10~60분), 최대 횟수, 허용 명령을 고를 수 있고 선택은 이 PC에 저장됩니다. 목표·보고·폴더는 설정에 저장하지 않습니다. 기본값은 토큰을 아끼는 낮은 추론 강도이며, Claude는 `sonnet`, Codex는 CLI 기본 모델입니다. Codex 목록은 0.179.0에 내장된 목록이며 계정에서 쓸 수 없는 모델은 실행 시 안내합니다. 지시 AI에는 직전 보고를 최대 6,000자, 실행 AI에는 최대 3,000자 전달하고 그 이전 보고는 400~500자로 줄입니다. 줄일 때는 앞부분과 끝부분을 함께 남깁니다. 보고는 다음 작업에 필요한 내용(바꾼 것, 확인 결과, 남은 일)을 15줄 이내로 요청하므로 보통은 잘리지 않습니다.

**연결과 재시도**: 시작할 때 필요한 계정(Claude는 항상, ChatGPT는 Codex가 지시할 때)의 설치·서명·구독 로그인을 먼저 확인하고, 하나라도 안 되면 AI를 호출하지 않고 알려줍니다. 연결 끊김이나 형식이 틀린 응답 같은 일시적 오류는 3초 뒤 한 번만 자동으로 다시 시도하고 횟수를 화면과 기록에 남깁니다. 사용량 한도, 로그인 만료, 시간 초과, 사용자 중지는 재시도하지 않습니다.

**알림**: 창을 보고 있지 않을 때 답변이 필요하거나 끝나면 Windows 알림과 작업 표시줄 깜박임으로 알립니다. 실행 중에는 PC가 절전으로 들어가지 않게 하며(화면은 꺼질 수 있음), 진행 화면에 두 AI가 쓴 토큰 합계를 표시하고 기록에도 남깁니다. 입력 토큰에는 캐시된 입력이 포함됩니다.

**멈추는 조건**은 `electron/agent-loop.ts`가 판단합니다: 완료 판정, 최대 횟수, 사용자 중지, 재시도 후에도 남은 실행 오류, 시간 초과(지시 3분, 실행은 설정한 시간), 사용량 한도, 재시도 후에도 남은 JSON 해석 실패, 같은 거절·같은 판정 이유·같은 지시의 2회 연속. 권한 거절이 있거나 삭제·배포·push·결제·외부 전송으로 보이는 지시는 실행하지 않고 사용자에게 묻습니다. 답변하면 답변을 포함한 요약과 남은 횟수로 이어갑니다.

**권한**: `--permission-mode dontAsk`와 `--restricted`로 실행해 목록에 없는 작업은 모두 거절합니다. `acceptEdits`는 `rm`, `mv` 같은 명령도 자동 허용하므로 쓰지 않습니다. 프로젝트와 사용자 설정의 허용 규칙·훅은 적용되지 않고, 파일 도구는 선택한 폴더 안으로 제한됩니다. 허용한 명령이 없으면 셸 도구 자체를 제공하지 않습니다. 명령은 글자 그대로만 허용하며 와일드카드·연결 연산자와 삭제·배포·push·전송 명령은 등록할 수 없습니다.

알아둘 한계:

- 명령을 하나라도 허용하면 Claude Code가 자체적으로 안전하다고 보는 읽기 전용 명령(`ls` 등)은 목록에 없어도 실행될 수 있습니다.
- `npm test`를 허용하면 에이전트가 고친 스크립트와 테스트 코드도 그 명령으로 실행됩니다. OS 샌드박스는 아닙니다.
- 위험한 지시 감지는 문구 기반의 보조 장치입니다. 실제 차단은 CLI 권한이 담당합니다.

자식 프로세스에는 허용 목록의 환경 변수만 전달하므로 API 키는 넘어가지 않습니다. 매 실행 전에 구독 로그인을 확인하고 API 키 로그인은 거부합니다. Windows에서는 공식 설치 위치와 Anthropic/OpenAI 서명을 확인합니다. Claude Code는 필요한 옵션이 있는지 확인하고, Codex는 검증한 **0.179.0 이상**을 지원하며 매번 옵션과 엄격 설정을 다시 확인합니다(`npm install -g @openai/codex`). 이전 0.160.1 지원은 제거했으며 위의 22차 기록은 당시 버전 기준입니다.

기록은 기존 `loop-history` 암호화 저장소에 `schemaVersion: 2`로 보관합니다. 완료뿐 아니라 중지·실패·최대 횟수 도달도 남기며, 기존 기록 형식은 그대로입니다. renderer는 에이전트 기록을 저장할 수 없습니다. IPC 9개를 추가했고 기존과 같은 창·프레임·URL 검증을 적용합니다. 프로젝트의 절대 경로는 renderer에 보내지 않습니다.

가짜 CLI 검증은 `npm.cmd test`(`tests/agent-loop.test.ts`)와 `npm.cmd run test:agent`로 실행합니다.
