# 보안 정책 · Security Policy

[English](#security-policy-in-english)

## 지원하는 버전

가장 최근 [릴리스](https://github.com/SeohoKim02/seohokim-loop/releases/latest)만 고칩니다.

## 취약점을 알리는 방법

**공개 Issue나 Discussion에 쓰지 마세요.** GitHub의 비공개 제보를 이용해 주세요.

1. 이 저장소의 **Security** 탭을 엽니다.
2. **Report a vulnerability**를 누릅니다. ([바로 가기](https://github.com/SeohoKim02/seohokim-loop/security/advisories/new))
3. 다시 일으키는 순서, 영향, 앱 버전과 Windows 버전을 적어 주세요.

개인이 운영하는 프로젝트라 답변에 시간이 걸릴 수 있습니다. 고친 뒤에는 변경 기록에 알리고, 원하시면 제보자 이름을 함께 적습니다.

## 보안 문제로 다루는 것

- 작업하는 곳이 고른 폴더 밖의 파일을 읽거나 바꿀 수 있는 경우
- 허용하지 않은 명령이 실행되거나, 권한 설정을 우회할 수 있는 경우
- 작업 보고나 파일 안의 문장이 지시하는 곳을 속여, 삭제·배포·push·결제·외부 전송을 사용자 확인 없이 진행시키는 경우
- API 키, 토큰, 비밀번호가 앱, 기록, 로그, 자식 프로세스로 새는 경우
- 기록이 암호화되지 않은 채 저장되는 경우
- 화면(렌더러)에서 메인 프로세스의 기능을 허용된 범위 밖으로 쓸 수 있는 경우

## 다루지 않는 것

- Claude Code, Codex 등 공식 CLI 자체의 취약점: 각 제공사에 알려 주세요.
- 사용자가 직접 허용한 명령이 한 일
- 설치 파일에 코드 서명이 없어 Windows가 보여 주는 경고

---

## Security Policy in English

### Supported versions

Only the latest [release](https://github.com/SeohoKim02/seohokim-loop/releases/latest) receives fixes.

### Reporting a vulnerability

**Do not write it in a public issue or discussion.** Use GitHub's private reporting.

1. Open the **Security** tab of this repository.
2. Press **Report a vulnerability**. ([direct link](https://github.com/SeohoKim02/seohokim-loop/security/advisories/new))
3. Describe the steps to reproduce it, the impact, the app version and the Windows version.

This project is run by one person, so an answer can take a while. A fix is announced in the changelog, with your name if you want it there.

### What counts as a security problem

- A worker can read or change files outside the chosen folder.
- A command that was not allowed runs, or the permission setting can be bypassed.
- Text in a report or in a file tricks the director into going ahead with deleting, deploying, pushing, paying or sending data out without the user's confirmation.
- An API key, token or password leaks into the app, the history, a log or a child process.
- History is stored unencrypted.
- The screen (renderer) can use functions of the main process beyond what is allowed.

### Out of scope

- Vulnerabilities of the official CLIs themselves (Claude Code, Codex): report them to their vendors.
- What a command did that the user allowed.
- The Windows warning shown because the installer is not code-signed.
