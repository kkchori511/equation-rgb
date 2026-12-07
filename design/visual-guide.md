# 수식 신호등 비주얼 가이드

## Blockus에서 가져온 색과 재질

Blockus는 화면의 바탕을 `#EEF2F7`, 상단의 밝은 지점을 `#F8FAFC`로 두고 어두운 남색 계열 글자를 쓴다. `PALETTE`의 연녹색 `#D8F1DF`, 노랑 `#FDF1CF`, 연빨강 `#FBDCDB`는 면을 넓게 채운다. 같은 색의 `PLASTIC`은 `#009B40`, `#FFCA05`, `#F41418`처럼 더 진하다. 밝은 측면 `#47DC7C`, `#FFE96B`, `#FF6651`과 짙은 모서리가 함께 있어 재질의 두께가 읽힌다. [palette.ts](../../blockus/src/ui/palette.ts), [index.css](../../blockus/src/index.css)

16:9 참고 화면에서는 상단과 왼쪽의 얇은 반사선, 안쪽 테두리, 색이 번지는 바닥 그림자가 플라스틱 조각을 드러낸다. 이 원리를 수식 칸에 적용해 위쪽에 흰 반사광, 아래쪽에 색 있는 바닥면, 중앙에 어두운 수학 기호를 둔다. 패널과 빈 칸에는 차가운 청회색 계열을 쓰고, 조작과 포커스는 파랑으로 표시한다. [Blockus 참고 화면](../../blockus/design/screens/stage3-16x9.png)

## 색과 상태

| 상태 | 베이스 | 면 중간 | 하이라이트 | 모서리 | 글로우 | 배경 | 글자 | 표식 |
|---|---|---|---|---|---|---|---|---|
| 초록 | `#58E0A2` | `#A7F7CD` | `#E7FFF4` | `#188B63` | `#32C68B` | `#EAFBF4` | `#0D542F` | 체크, 위치 일치 |
| 노랑 | `#FFD05E` | `#FFED9E` | `#FFFCE4` | `#A97614` | `#F0B436` | `#FFF8E3` | `#684503` | 좌우 이동 화살표, 다른 위치 |
| 빨강 | `#FF8FA1` | `#FFC7D0` | `#FFF0F3` | `#B54460` | `#F26B83` | `#FFF0F3` | `#732039` | ×, 일치 없음 |

글자는 배경이 가장 진한 베이스에서도 초록 **5.42:1**, 노랑 **5.91:1**, 빨강 **4.86:1** 수준으로 대비된다. 글로우는 타일 바깥에만 주고, 아이콘 안쪽의 상태 표식은 글자색을 재사용한다. 상태 칸은 스크린 리더에 `7번째 칸, 3, 다른 위치`처럼 읽히게 한다. 화면과 칠판에서 색을 구별하기 어려울 때도 표식과 범례로 상태를 알 수 있다.

## CSS 적용 예

전역 배경·표면·본문·강조·모서리는 Astryx의 `--color-background-body`, `--color-background-surface`, `--color-text-primary`, `--color-accent`, `--radius-container`에 연결할 수 있다. 게임 타일에만 상태별 변수를 연결한다. 아래는 도입에 필요한 스타일 예시다.

```css
:root {
  --color-background-body: #eef4fb;
  --color-background-surface: #ffffff;
  --color-text-primary: #182b47;
  --color-text-secondary: #4e6581;
  --color-accent: #2468cf;
  --radius-container: 24px;

  --rgb-sky: #fafcff;
  --rgb-border: #d4e1ee;
  --rgb-tile-empty: #f7fafe;
  --rgb-focus: #1f67d5;
  --rgb-focus-halo: #dceafe;
  --rgb-tile-radius: 14px;
  --rgb-key-min: 44px;
  --rgb-shadow: 0 1px 2px #182b470d, 0 8px 24px #182b4710;
  --rgb-page: radial-gradient(ellipse at 20% 5%, #e6f1ff, transparent 55%),
              radial-gradient(ellipse at 88% 90%, #e4f6f1, transparent 42%),
              linear-gradient(180deg, var(--rgb-sky), var(--color-background-body));
}

.signal-tile[data-state="green"] {
  --tile-base: #58e0a2;
  --tile-mid: #a7f7cd;
  --tile-highlight: #e7fff4;
  --tile-edge: #188b63;
  --tile-glow: #32c68b;
  --tile-bg: #eafbf4;
  --tile-ink: #0d542f;
}

.signal-tile[data-state="yellow"] {
  --tile-base: #ffd05e;
  --tile-mid: #ffed9e;
  --tile-highlight: #fffce4;
  --tile-edge: #a97614;
  --tile-glow: #f0b436;
  --tile-bg: #fff8e3;
  --tile-ink: #684503;
}

.signal-tile[data-state="red"] {
  --tile-base: #ff8fa1;
  --tile-mid: #ffc7d0;
  --tile-highlight: #fff0f3;
  --tile-edge: #b54460;
  --tile-glow: #f26b83;
  --tile-bg: #fff0f3;
  --tile-ink: #732039;
}

.signal-tile {
  position: relative;
  display: grid;
  place-items: center;
  border: 1px solid var(--rgb-border);
  border-radius: var(--rgb-tile-radius);
  background: var(--rgb-tile-empty);
  color: var(--color-text-primary);
  font-variant-numeric: tabular-nums;
}

.signal-tile:is([data-state="green"], [data-state="yellow"], [data-state="red"]) {
  background: var(--tile-bg);
  background-image: linear-gradient(
    180deg,
    var(--tile-highlight) 0%,
    var(--tile-mid) 37%,
    var(--tile-base) 100%
  );
  border-color: var(--tile-edge);
  color: var(--tile-ink);
  box-shadow:
    inset 0 0 0 2px rgb(255 255 255 / 0.44),
    inset 0 -3px 0 rgb(20 36 55 / 0.12),
    0 2px 0 var(--tile-edge),
    0 5px 14px color-mix(in srgb, var(--tile-glow) 33%, transparent);
}

.signal-tile:is([data-state="green"], [data-state="yellow"], [data-state="red"])::before {
  content: "";
  position: absolute;
  inset: 5px 6px auto;
  height: 26%;
  border-top: 1px solid rgb(255 255 255 / 0.9);
  border-radius: calc(var(--rgb-tile-radius) - 5px);
  background: linear-gradient(180deg, rgb(255 255 255 / 0.32), transparent);
  pointer-events: none;
}

.signal-tile__token {
  position: relative;
  z-index: 1;
}

.signal-tile__mark {
  position: absolute;
  z-index: 1;
  inset: 5px 6px auto auto;
  color: var(--tile-ink);
}

.signal-tile[data-active="true"],
.keypad-button:focus-visible {
  outline: 2px solid var(--rgb-focus);
  outline-offset: 2px;
}

.keypad-button {
  min-block-size: var(--rgb-key-min);
  min-inline-size: var(--rgb-key-min);
}

@media (prefers-reduced-motion: reduce) {
  .signal-tile,
  .signal-celebration {
    animation: none;
    transition: none;
  }
}

@media (forced-colors: active) {
  .signal-tile {
    border: 1px solid CanvasText;
    box-shadow: none;
  }

  .signal-tile[data-active="true"],
  .keypad-button:focus-visible {
    outline-color: Highlight;
  }
}
```

두꺼운 표면은 면의 그라데이션으로 표현하고, 투과광은 흰 반사선과 외곽 확산으로 표현한다. 전체 타일의 투명도를 낮추면 수식과 표식의 대비도 함께 약해지므로 흰색 알파는 반사광에만 적용한다. 여러 행이 쌓인 화면에서도 카드를 흐리지 않도록 넓은 블러와 상시 깜빡임은 피한다. Astryx를 쓰는 화면에서는 키패드와 상단 내비게이션을 표준 `Button` 및 `Theme`에 연결하고, `SignalTile`의 상태 표면만 위 스타일을 적용한다.

## 화면 구성과 반응형

- **데스크톱·전자칠판** — 상단에서 모드와 과목을 바꾸고, 왼쪽에 보드와 키패드를 배치한다. 오른쪽에 세 상태 범례와 선택 힌트가 있다. 활성 칸의 파란 테두리는 완료 칸의 상태색과 구별한다. 전자칠판에서는 키와 수식 글자를 함께 확대한다.
- **태블릿** — 보드와 키패드를 우선한다. 가용 폭이 부족하면 범례를 보드 제목 아래 한 줄로 이동하고 힌트는 별도 버튼으로 연다.
- **모바일** — 키패드는 6열 안팎에 44px 이상 터치 영역을 유지하고, 숫자는 앞에 두며 과목 기호의 상대 순서를 고정한다. 보드는 동일 너비의 열을 쓰고 행을 줄바꿈하지 않는다. 13칸에서 `d/dx`가 들어갈 폭까지 확보할 수 없으면 **보드 전체**가 가로로 움직이도록 하고 현재 입력 칸으로 이동한다. 줄별로 독립 스크롤을 만들면 세로 위치 비교가 어려워진다.
- **타이포그래피** — 한국어 UI는 Pretendard 계열, 수학 토큰은 `Cambria Math`, `STIX Two Math`, 시스템 수학 글꼴 순으로 대체한다. `−`, `Σ`, `Π`, `∫`, `→`는 프로젝트가 택한 실제 글꼴에서 검사한다.
- **앱 정보** — 목업 헤더의 얼굴·앱 이름·버전은 기존 서명 버튼에 해당한다. 앱 정보 창을 연결할 때 제작 표기는 `Made by 김한량 디지털 공방`을 사용한다.

## 과목 심볼과 에셋

| 과목 | SVG 심볼 ID | 포인트 배경 / 선 | 모티프 |
|---|---|---|---|
| 공통수학1 | `common-1` | `#E8F0FF` / `#204DA2` | 이차함수 곡선 |
| 공통수학2 | `common-2` | `#DFEFFD` / `#175D82` | 원과 좌표축 |
| 대수 | `algebra` | `#ECE9FC` / `#5B4296` | 증가하는 지수 곡선 |
| 미적분Ⅰ | `calculus-1` | `#E0F6F3` / `#11695B` | 곡선과 접선 |
| 확률과 통계 | `probability` | `#F8ECDA` / `#784C13` | 도수 막대 |
| 미적분Ⅱ | `calculus-2` | `#E5F2EC` / `#1D634B` | 두 적분 곡선 |
| 기하 | `geometry` | `#F1E9F5` / `#713A7D` | 공간 삼각 구조 |

- [앱 아이콘](../public/icon.svg)은 세 타일 위에 등호·합 기호·파이를 배치했다. [파비콘](../public/favicon.svg)은 48단위 도형으로 단순화했다.
- [홈 히어로](../public/assets/hero-signal.svg)는 920×456 투명 벡터다. 히어로와 [트로피](../public/assets/trophy-glow.svg) 옆에 같은 의미의 본문이 있으면 `alt=""`로 중복 낭독을 줄인다.
- [과목 심볼](../public/assets/subjects-emblems.svg)은 개별 ID를 `<use href="/assets/subjects-emblems.svg#algebra">`로 참조할 수 있다. 과목 이름을 버튼 텍스트로 유지한다.
- [플레이 목업 PNG](mockups/gameplay-16x9.png)와 [편집용 SVG](mockups/gameplay-mockup.svg)는 대수의 실제 10칸 로그 템플릿에서 만든 작성 예다. 제출 이력에 반복 기호가 있을 때도 위치를 우선 판정한 결과를 보여준다.
