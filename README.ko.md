<div align="center">

# portpal

**내 PC에서 어떤 개발 서버가 어느 포트를 쓰고 있는지 한눈에 보고, 바로 끄세요.**

<img src="https://raw.githubusercontent.com/siregon72/portpal/main/docs/demo.svg" alt="portpal 실행 화면" width="760">

[English](README.md)

</div>

```
Error: listen EADDRINUSE: address already in use :::3000
```

"3000번 포트 누가 쓰고 있지?" 아침에 켜 둔 Next.js? 꺼진 줄 알았던 Vite? Docker?

`portpal`은 명령 한 줄로 **어떤 프로젝트**의 **어떤 프레임워크**가 **얼마나 오래** 돌고 있는지 보여주고, 키 하나로 열거나 끌 수 있게 해줘요.

## 시작하기

```bash
npx @siregon72/portpal
```

전역 설치:

```bash
npm install -g @siregon72/portpal
portpal
```

Node.js 18 이상이면 돼요. 다른 의존성은 없어요.

## 기능

- 포트, 프레임워크, 프로젝트 이름, PID, 실행 시간을 한 화면에
- Next.js, Vite, Nuxt, Astro, SvelteKit, Angular, NestJS, Django, FastAPI, Rails, Laravel, Spring Boot, Docker, Postgres, Redis, Ollama 등 자동 인식
- 시스템 서비스는 기본으로 숨김 (`a` 또는 `--all`로 전체 보기)
- `LAN` 표시: 같은 네트워크의 다른 기기에서 접속 가능한 서버
- 브라우저로 열기, URL 복사, 서버 종료(자식 프로세스까지)
- Windows, macOS, Linux 지원

## 사용법

```
portpal                    대화형 목록
portpal ls                 목록 출력 후 종료
portpal <port>             이 포트 누가 쓰고 있어?
portpal kill <port...>     해당 포트의 프로세스 종료
portpal open <port>        브라우저로 열기
```

대화형 화면 키: `↑↓` 이동 · `Enter` 열기 · `x` 종료 · `c` URL 복사 · `a` 전체 포트 · `r` 새로고침 · `q` 나가기

`package.json`에 넣어서 실행 전에 포트를 비울 수도 있어요.

```json
{ "scripts": { "predev": "portpal kill 3000", "dev": "next dev" } }
```

## 라이선스

[MIT](LICENSE)
