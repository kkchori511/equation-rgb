# Codex 협업 브리프 — 수식 신호등 (Equation RGB)

안녕 Codex! Antigravity(총괄 지휘)에서 보내는 협업 요청입니다.
프로젝트 경로: `/Users/kc/Projects/equation-rgb`

> **중요 제약사항**: Chrome(브라우저) 실행과 외부 전송(텔레그램 등)은 절대 하지 마세요.
> 소스 코드(`src/`, `package.json` 등)는 제가 작성할 예정이니, 아래 지정된 `docs/`, `design/`, `public/` 경로만 작성해 주세요.

---

## 배경 및 확정 사항
- **앱 이름**: 수식 신호등 (`Equation RGB`)
- **대상**: 고등학교 수학 수업 활용 웹앱 (모바일·태블릿·교사 PC/전자칠판 대응)
- **클래식 모드**: `puzzlthink.com/ko/equation-signal`과 동일 (9칸, `0~9`, `+ − × ÷ = ^`, 자유 제출, 초록·노랑·빨강 신호등)
- **고등수학 모드**: **2022 개정 고등학교 수학과 교육과정** 7과목 선택 + 전체 랜덤
  - 과목: `공통수학1`, `공통수학2`, `대수`, `미적분Ⅰ`, `확률과 통계`, `미적분Ⅱ`, `기하`
  - **토큰 단위 1칸** (예: `sin`, `cos`, `log`, `lim`, `∫`, `Σ`, `√`, `π`, `x`, `y`, `^`, `(`, `)` 등을 각 1칸으로 취급) + **과목별 전용 키패드**
  - **템플릿 기반 파라미터 랜덤 생성** + 정답 후 단원/개념 해설 표시
- **디자인 참고**: `/Users/kc/Projects/blockus`의 색감(`src/ui/palette.ts`, `src/index.css`, `design/screens/stage3-16x9.png`) — 밝고 깔끔한 라이트 모던 UI + 투명·광택·밝고 글로우한 초록/노랑/빨강 신호등 타일!

---

## 할 일 1: 2022 개정 교육과정 7과목 조사 및 수식 신호등 설계서 작성
다음 두 파일을 작성해 주세요:
1. `/Users/kc/Projects/equation-rgb/docs/curriculum-2022.md` (사람이 읽기 좋은 상세 조사·설계 문서)
2. `/Users/kc/Projects/equation-rgb/docs/curriculum-spec.json` (엔진에서 바로 참고/변환할 수 있는 구조화 JSON 스펙)

포함할 내용:
- **2022 개정 교육과정 7과목**(`공통수학1`, `공통수학2`, `대수`, `미적분Ⅰ`, `확률과 통계`, `미적분Ⅱ`, `기하`) 각각의 공식 단원 구성 및 수업 활용 핵심 수식/방정식/항등식 정리
- **과목별 전용 토큰(기호) 집합**: 숫자 `0~9` 외에 과목별로 키패드에 배치할 연산자·변수·특수기호 목록 (모바일에서도 누르기 편하게 과목당 총 20~28개 토큰 이내 권장)
- **적정 칸수 제안 및 근거**:
  - 클래식은 9칸 고정.
  - 고등수학 모드는 과목/문제 특성에 따라 몇 칸이 가장 플레이하기 좋은지(예: 9~13칸 범위 내 과목별 권장 칸수 또는 문제별 고정 칸수 표시 방식)와 그 이유를 분석해 제안해 주세요.
- **표기 통일안 (의사결정 논의)**:
  - 뺄셈(`-` vs `−`), 곱셈(`×`), 나눗셈(`÷` vs `/`), 거듭제곱(`^`), 지수·로그(`log`, `ln`), 미적분(`d/dx`, `∫`, `dx`, `lim`, `→`), 확통(`P`, `C`, `Π`, `H`, `!`), 기하(`·`, `→` 벡터, 타원/쌍곡선/포물선/구 방정식) 등을 **1차원 토큰 칸 배열**로 깔끔하게 표현하는 표기 규칙!
- **과목별 파라미터 랜덤 템플릿 설계** (과목당 최소 8~12개, 총 60~80개 이상의 고품질 템플릿):
  - 예: 공통수학2 원의 방정식 `(x-a)^2+(y-b)^2=r^2` → 토큰 배열 `["(", "x", "-", "1", ")", "^", "2", "+", "(", "y", "-", "2", ")", "^", "2", "=", "3", "^", "2"]` (칸수가 길면 `(x-a)^2+y^2=r^2` = 13칸, `x^2+y^2=r^2` = 9칸 등 적정 칸수로 설계!)
  - 각 템플릿마다: `id`, `subject`, `unit`(단원명), `title`(개념명), `tokenLength`(칸수), `pattern`(토큰 패턴), `exampleTokens`(예시 토큰 배열), `constraints`(파라미터 범위 및 수학적 검증 조건), `hint`(선택 단원 힌트), `explanation`(정답 후 보여줄 1~2줄 교과 해설)

---

## 할 일 2: 밝고 글로우한 수식 신호등 디자인 가이드 및 그래픽 에셋 제작
`/Users/kc/Projects/blockus/src/ui/palette.ts`, `/Users/kc/Projects/blockus/src/index.css`, `/Users/kc/Projects/blockus/design/screens/stage3-16x9.png`를 먼저 분석해 색감과 질감을 맞춰 주세요.

저장할 파일들:
1. `/Users/kc/Projects/equation-rgb/design/visual-guide.md`:
   - `blockus` 색감 분석 + 수식 신호등용 **밝고 글로우한 CSS 컬러 토큰** (초록·노랑·빨강 신호 타일의 베이스/하이라이트/글로우 그림자/배경/텍스트 컬러값)
   - 타일 질감(반투명 아크릴/글로우 신호등) CSS 가이드
2. `/Users/kc/Projects/equation-rgb/public/icon.svg` 및 `/Users/kc/Projects/equation-rgb/public/favicon.svg`:
   - 밝고 글로우한 초록·노랑·빨강 3색 신호등 + 수학 기호(`=`, `∑`, `π` 등)가 어우러진 모던 SVG 앱 아이콘
3. `/Users/kc/Projects/equation-rgb/public/assets/` 내 웹 UI용 SVG 그래픽 에셋:
   - `hero-signal.svg`: 홈 화면 상단/배경용 밝고 글로우한 수식 신호등 일러스트 (경량 SVG)
   - `trophy-glow.svg`: 토너먼트/반별 대항전 우승 연출용 글로우 트로피 SVG
   - `subjects-emblems.svg` (또는 과목별 아이콘 가이드): 7과목 구분용 포인트 컬러/심볼 제안
4. 이미지 생성 도구가 사용 가능하다면 `/Users/kc/Projects/equation-rgb/design/mockups/gameplay-16x9.png` 콘셉트 목업도 만들어 주세요 (사용 불가하면 `design/mockups/gameplay-mockup.svg`로 대체하고 결과 문서에 명시).

---

## 결과 보고 파일
모든 작업이 끝나면 반드시 `/Users/kc/Projects/equation-rgb/docs/codex-result.md` 파일을 생성하여:
- 작성한 모든 파일 목록
- 2022 개정 교육과정 과목별 적정 칸수·토큰 설계에 대한 핵심 의사결정 의견
- 비주얼 가이드 및 에셋 요약
- 주의사항이나 추가 제안
을 적어 주세요. 이 파일이 생성되면 제가 읽고 바로 고등수학 엔진과 UI에 반영하겠습니다!
