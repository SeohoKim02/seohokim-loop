# 변경 기록 · Changelog

버전은 [유의적 버전](https://semver.org/lang/ko/)을 따릅니다. · Versions follow [Semantic Versioning](https://semver.org/).

## [0.1.3] - 2026-12-27

### 추가

- **실행 중 폴더 지정**: AI가 질문하며 기다릴 때 내 폴더를 지정하면 그 폴더에서 이어서 작업합니다.
- **폴더 현황**: 고른 폴더의 크기, 마지막 변경일, git 상태를 앱이 직접 재서 지시하는 곳에 알려 줍니다. 명령을 허용할 필요가 없습니다.
- **정리**: 지울 후보를 크기와 함께 목록으로 보여 주고, 사용자가 체크한 것만 앱이 휴지통으로 옮깁니다. 여기에만 있는 git 작업이 있을 수 있으면 표시합니다.

### 수정

- 사용 토큰에서 새 입력과 캐시에서 다시 읽은 양을 나눠 보여 줍니다.
- 폴더 없이 시작한 일에 내 파일이 필요하면, 볼 수 없는 곳을 찾느라 토큰을 쓰지 않고 바로 폴더를 묻도록 지시합니다.

### Added

- **Choose a folder during a run**: while the AI waits for an answer, choose your folder and the work continues there.
- **Folder overview**: the app itself measures size, last change and git state of the chosen folder and tells the director. No command has to be allowed.
- **Clean-up**: candidates are listed with their size, and only what you tick is moved to the recycle bin, by the app. Items that may hold git work that exists only there are marked.

### Fixed

- Token use shows new input and input re-read from the cache separately.
- When a run without a folder needs your files, the director is told to ask for the folder at once instead of spending tokens on looking where nothing can be seen.

## [0.1.2] - 2026-12-27

### 추가

- **폴더 없이 시작**: 작업할 폴더를 고르지 않아도 됩니다. 문서 폴더의 `SeohoKim Loop` 안에 새 폴더를 만들어 작업하고, 만든 파일이 없으면 그 폴더를 지웁니다.
- 진행 화면의 **작업 폴더 열기** 버튼으로 결과 파일을 바로 볼 수 있습니다.

### 수정

- 드라이브 전체나 사용자 폴더 전체를 고르면, 왜 안 되고 무엇을 고르면 되는지 안내합니다.

### Added

- **Start without a folder**: choosing a folder is optional. The work is done in a new folder inside `SeohoKim Loop` in your Documents, and that folder is removed if no file was made.
- **Open the work folder** in the progress view shows the resulting files.

### Fixed

- Choosing a whole drive or your whole user folder now explains why it is refused and what to choose instead.

## [0.1.1] - 2026-12-24

### 추가

- **버튼 하나로 연결**: Claude나 Codex의 공식 CLI가 없거나 오래됐으면 계정 줄의 버튼이 설치·업데이트하고, 필요하면 로그인 창까지 엽니다. 터미널과 Node.js가 필요 없습니다.
- OpenAI 공식 설치 프로그램으로 설치한 Codex도 인식합니다.

### 수정

- 업데이트나 설치가 필요한데 "로그인이 필요합니다"라고 안내하던 문구를 바로잡았습니다.

### Added

- **Connect with one button**: when the official CLI of Claude or Codex is missing or outdated, the button in the account bar installs or updates it and opens the sign-in if needed. No terminal and no Node.js.
- A Codex installed with OpenAI's own installer is recognised.

### Fixed

- The setup said a sign-in was needed when an update or an installation was.

## [0.1.0] - 2026-12-23

첫 공개 버전입니다. · The first public release.

### 추가

- **에이전트 반복**: 맡길 일과 완성 기준을 한 번 적으면 지시 → 작업 → 보고 → 검토를 끝날 때까지 자동으로 반복합니다.
- **네 가지 도구 조합**: 지시하는 곳은 Claude 또는 ChatGPT, 작업하는 곳은 Claude Code 또는 Codex(1~3곳)를 고릅니다. API 키가 아니라 구독 로그인을 씁니다.
- **설정**: 모델, 추론 강도, 작업하는 곳의 권한(읽기만 / 파일 수정 / 파일 수정 + 허용한 명령), 끝내는 조건(완성되면 끝 / N회 반복), 한 번 작업의 제한 시간(10~60분 또는 제한 없음). 실행 중에도 바꿀 수 있습니다.
- **사용량 한도 대기**: 5시간·주간 한도에 걸리면 초기화 1분 뒤에 같은 단계부터 이어 갑니다. 초기화 시각을 모르면 고른 간격으로 다시 시도하고, 기다리지 않고 멈추게 할 수도 있습니다.
- **토큰 절약**: 지시마다 새 세션에서 시작하고, 지시하는 곳에는 압축한 진행 요약만 보냅니다.
- **안전**: 권한 우회 옵션을 쓰지 않고, 지시하는 곳은 파일을 읽거나 바꾸지 못하며, 삭제·배포·push·결제·외부 전송이 필요하면 멈추고 사용자에게 묻습니다.
- **기록**: 끝난 작업을 Windows의 암호화 저장소에 보관합니다.
- **한국어·영어** 화면과 Windows 설치 파일.

### Added

- **Agent loop**: write the request and when it is done once, and instruct → work → report → review repeats by itself until it is finished.
- **Four tools, any combination**: Claude or ChatGPT directs; Claude Code or Codex (one to three) does the work. It uses your subscription sign-in, not API keys.
- **Settings**: model, reasoning effort, a worker's permission (read only / edit files / edit files + allowed commands), when to stop (when done / after N rounds), time limit per task (10 to 60 minutes or none). They can be changed while a run is in progress.
- **Waiting at a usage limit**: at a 5-hour or weekly limit the run continues from the same step 1 minute after the reset. When the reset time is unknown it tries again at the interval you chose, or stops if you prefer.
- **Fewer tokens**: every instruction starts in a fresh session, and the director receives only a compressed summary of the progress.
- **Safety**: no permission bypass, a director that cannot read or change files, and a stop with a question to the user whenever deleting, deploying, pushing, paying or sending data out would be needed.
- **History**: finished runs are kept in Windows' encrypted storage.
- **Korean and English** screens, and a Windows installer.

[0.1.1]: https://github.com/SeohoKim02/seohokim-loop/releases/tag/v0.1.1
[0.1.0]: https://github.com/SeohoKim02/seohokim-loop/releases/tag/v0.1.0
