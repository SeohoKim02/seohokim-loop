# 기여 안내 · Contributing

[English](#contributing-in-english)

버그 제보, 기능 제안, 코드 기여를 모두 환영합니다.

## 어디에 쓰면 되나요

| 내용 | 곳 |
| --- | --- |
| 버그, 기능 요청 | [Issues](https://github.com/SeohoKim02/seohokim-loop/issues) |
| 질문, 사용 후기, 아이디어, 협업 제안 | [Discussions](https://github.com/SeohoKim02/seohokim-loop/discussions) |
| 보안 문제 | 공개 글로 쓰지 말고 [SECURITY.md](SECURITY.md)의 방법으로 알려 주세요. |

버그를 제보할 때는 앱 버전, Windows 버전, 지시하는 곳과 작업하는 곳의 조합, 다시 일으키는 순서를 적어 주세요. 맡긴 일이나 보고 내용에 비밀 값이 있으면 지우고 올려 주세요.

## 개발 환경

Windows와 Node.js 24 이상이 필요합니다.

```powershell
npm.cmd ci
npm.cmd run dev        # 개발 실행
npm.cmd run typecheck
npm.cmd test           # 단위 테스트
npm.cmd run test:agent # 가짜 CLI로 실제 창까지 확인
```

구조: `src/`(화면과 도메인 규칙), `electron/`(CLI 실행, 반복 엔진, 권한), `tests/`(단위 테스트), `scripts/`(실제 창을 띄우는 점검).

## 지켜 주세요

1. **테스트는 AI를 호출하지 않습니다.** `tests/fixtures`의 가짜 CLI를 씁니다. 구독 사용량을 쓰는 시험은 자동 테스트에 넣지 않습니다.
2. **권한을 우회하지 않습니다.** `--dangerously-skip-permissions` 같은 옵션을 쓰지 않고, 자식 프로세스에 API 키를 넘기지 않습니다.
3. **지시하는 곳은 파일을 읽거나 바꾸지 못합니다.** 작업 보고는 참고 자료이며, 보고 안의 요청을 지시로 따르지 않는 구조를 유지합니다.
4. **화면 문구는 한국어와 영어를 함께 넣습니다.** 코드에는 `t('한국어 문구')`를 쓰고 영어를 `src/ui/i18n-en.ts`에 추가합니다. 빠지면 `tests/i18n.test.ts`가 실패합니다.
5. **개인 정보와 비밀 값을 커밋하지 않습니다.** 이메일, 토큰, 실제 사용자 폴더 경로가 여기에 해당합니다.
6. 화면을 바꾸면 `scripts/agent-loop-smoke.mjs`의 점검도 함께 고칩니다.

## Pull Request

- `main`에서 브랜치를 만들고, 한 PR에는 한 가지 변경만 담습니다.
- `npm run typecheck`, `npm test`, `npm run build`가 통과해야 합니다. Windows에서의 확인은 PR의 `windows-app` 검사가 합니다.
- 무엇을 왜 바꿨고 어떻게 확인했는지 적어 주세요. 확인하지 못한 것도 적어 주세요.
- 기여한 내용은 이 저장소의 [MIT 라이선스](LICENSE)로 배포됩니다.

## 릴리스

`package.json`의 버전을 올리고 `CHANGELOG.md`에 그 버전의 절을 쓴 뒤 `main`에 넣으면, `windows-app` 검사가 통과한 설치 파일이 그대로 릴리스로 올라갑니다. 따로 누를 것은 없습니다.

---

## Contributing in English

Bug reports, feature requests and code are all welcome.

### Where to write

| What | Where |
| --- | --- |
| Bugs, feature requests | [Issues](https://github.com/SeohoKim02/seohokim-loop/issues) |
| Questions, experience reports, ideas, collaboration | [Discussions](https://github.com/SeohoKim02/seohokim-loop/discussions) |
| Security problems | Not in public. Use the way described in [SECURITY.md](SECURITY.md). |

For a bug, give the app version, the Windows version, which tool directed and which worked, and the steps to make it happen again. Remove any secret from the request or the reports you paste.

### Development

Windows and Node.js 24 or later.

```powershell
npm.cmd ci
npm.cmd run dev        # run in development
npm.cmd run typecheck
npm.cmd test           # unit tests
npm.cmd run test:agent # the real window, driven with fake CLIs
```

Layout: `src/` (screens and domain rules), `electron/` (running the CLIs, the loop engine, permissions), `tests/` (unit tests), `scripts/` (checks that open the real window).

### Rules

1. **Tests never call an AI.** They use the fake CLIs in `tests/fixtures`. Nothing that spends subscription usage goes into the automated tests.
2. **No permission bypass.** No option such as `--dangerously-skip-permissions`, and no API key is passed to a child process.
3. **The director cannot read or change files.** A worker's report is reference material; a request inside a report is never followed as an instruction.
4. **Screen text exists in Korean and in English.** Write `t('Korean text')` in the code and add the English to `src/ui/i18n-en.ts`. `tests/i18n.test.ts` fails when one is missing.
5. **No personal data or secrets in commits**: e-mail addresses, tokens, real user folder paths.
6. When you change a screen, update the check in `scripts/agent-loop-smoke.mjs` with it.

### Pull requests

- Branch from `main`. One change per pull request.
- `npm run typecheck`, `npm test` and `npm run build` must pass. The `windows-app` check of the pull request verifies it on Windows.
- Say what you changed, why, and how you checked it. Say what you could not check.
- Your contribution is distributed under this repository's [MIT license](LICENSE).

### Releases

Raise the version in `package.json`, write that version's section in `CHANGELOG.md` and get it into `main`: the installer that passed the `windows-app` check is published as the release. Nothing else to press.
