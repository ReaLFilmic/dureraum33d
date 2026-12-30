# 부산 영화의전당 3D (Busan Cinema Center · BIFF 야외극장)

독립 실행·Vercel 즉시 배포용 3D 영화의전당 웹 앱입니다.

## Vercel 배포 방법
1. 이 폴더를 GitHub 새 저장소에 올린 뒤 **Vercel → Add New Project → Import**를 누르거나,
2. 폴더에서 `npx vercel --prod`를 실행하면 바로 배포됩니다.
3. *(선택)* Vercel 프로젝트 **Environment Variables**에 `TMDB_API_KEY`를 넣으면 자체 서버리스 API(`/api/bcc-poster`)로 현재 한국 상영작·개봉예정작 포스터 7장을 직접 받아옵니다. 미설정 시에도 자동으로 실시간 포스터를 표시합니다.

## 조작 방법
- **PC:** `WASD` / 방향키 이동 · `Shift` 달리기 · `Space` 점프 · 마우스 드래그(또는 화면 클릭 시 FPS 시점) 둘러보기
- **모바일:** 좌측 조이스틱 이동 · 화면 드래그 시점 회전
- **상단 버튼:** 야외극장 객석 / 두레라움 광장 / 에스컬레이터 / 포스터 게시판 빠른 이동, **BIFF 야경 ↔ 부산 낮** 전환, **영상 재생(MP4/WebM 파일)** 지원
