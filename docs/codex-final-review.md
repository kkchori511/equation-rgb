# 수식 신호등 최종 검수

`feat/mobile-fit-and-math-symbols`의 현재 작업 트리를 검사했다. 기준 커밋은 `e1ed7a0`, 검수한 `curriculum-spec.json`의 SHA-256은 `05810f6a87f669c37c37f0014aa1e6364fe479528677b0b3fbdbdcfab26703bf`다.

**7개 과목, 93개 템플릿, 1,693개 튜플에서 자동 출제 정답의 오계산·수학적 반례는 0건이다.** 정답과 조건의 수치·치환 불일치와 풀이를 무효로 만드는 정의역 누락도 발견하지 못했다. **P0는 0건이다.** P1에는 지시와 정답의 형식이 어긋나는 로그 8행, 비정상 수식을 받는 직접 출제 검증, 자동 문제 교체 뒤에도 남은 수열의 `n→0` 키를 기록했다.

## 전수 검산

| 과목 | 템플릿 | 튜플 | 독립 확인 항목 |
|---|---:|---:|---|
| 공통수학1 | 13 | 249 | 다항식 계수·나머지, 복소수, 근과 계수, 두 이차부등식의 부호, 순열·조합 |
| 공통수학2 | 12 | 358 | 원의 반지름, 직선의 통과점·기울기, 합집합·교집합, 역함수·합성함수, 평행이동 |
| 대수 | 14 | 196 | 지수·근호, 로그의 밑·진수와 거듭제곱, 삼각함수 주기·코사인법칙, 일반항·점화식·유한합 |
| 미적분Ⅰ | 12 | 141 | 연속과 약분에 의한 극한, 미분 계수, 접점·접선 기울기, 원시함수의 도함수 |
| 확률과 통계 | 15 | 257 | 조합·계승, 이항계수, 조건부확률·독립시행, 분포 모수, 기댓값·분산 |
| 미적분Ⅱ | 13 | 155 | 등비수열·급수 수렴, 지수·로그 극한, 연쇄·몫의 미분, 원시함수와 정의역 |
| 기하 | 14 | 337 | 포물선의 초점·접선, 타원·쌍곡선의 양의 분모, 구, 중점·평면, 벡터 연산 |
| 합계 | **93** | **1,693** | |

- 엔진의 난수 입력을 고정해 과목별 단원·템플릿·행을 직접 선택했다. 전체 정답 토큰과 실제 글이 있는 조건·힌트·해설 4,793개를 독립적으로 치환한 결과와 대조했다. 미치환 `{param}`, 키패드 밖 정답 토큰, 길이 또는 과목별 집계 불일치가 없었다. 각 템플릿의 첫 행은 `exampleTokens`와 일치했고 모든 행이 기본 길이 구문 검사를 통과했다. [문제 생성](../src/engine/highschool.ts#L150)
- 튜플의 종속 값을 정수·유리수로 다시 계산했다. 식 전체는 항등식 또는 교과 정의로 확인했다. 예를 들어 `vieta-equation`은 두 근을 대입하고 합·곱을 대조했다. `log-power-rule`은 `x=b^v`와 `x^p=b^(pv)`를 각 행에서 맞췄다. 미분·적분은 각 차수와 계수를 대조했고 급수는 공비와 첫째항을 사용했다. `plane-normal`은 법선과 점의 위치벡터의 내적을, `vector-dot-distrib`는 두 계산 순서를 각각 확인했다.
- 분모가 0이 되는 점, 로그의 양의 진수, 역함수의 정의역과 공역, 적분 구간, 조건부확률의 양의 분모를 점검했다. `ln(x^a)`의 힌트는 `x>0`으로 제한되어 짝수 지수의 음수 구간 반례가 해소됐다. `∫a/x dx`는 `x>0`을 명시하고 음수 구간의 `ln|x|`를 별도로 설명한다. 함수 극한에서 현재 식을 약분하는 계산은 접근점 주변의 타당한 범위에서 성립한다.
- [HTML 검수표](problem-review.html)의 93개 대표식과 타일, 추가 예시 257개, 7개 키패드를 실제 생성 결과와 비교했다. 단원, 제목, 길이, 튜플 수 및 각 대표식의 표시 문구도 일치했다. 표의 번호는 검수용으로 유지된다.
- `npm test` 4개 파일·19개 테스트, `tsc --noEmit -p tsconfig.app.json`, `git diff --check`를 통과했다. UI는 React 정적 출력과 CSS를 대조했다. Chrome 없이 로컬 WebKit의 픽셀 검사를 시도했으나 샌드박스가 WebKit 자식 프로세스를 차단해 측정값을 얻지 못했다. 실기기에서의 글자 겹침과 터치 조작은 미확인이다.

## P0 — 자동 출제 정답 오류 없음

이전 `calculus-2.limit-n0-linear`는 자동 출제에서 제거됐다. 교체된 `calculus-2.limit-geometric-seq`의 8행은 `2≤b≤9`에서 공비 `1/b`의 절댓값이 1보다 작아 모두 0으로 수렴한다. [교체 데이터](curriculum-spec.json#L9156)

## P1 — 수정 권장

### 1. `algebra.log-power-rule`의 지시와 채점 형식이 다른 8행

첫 튜플 `[2,4,2,2]`의 지시는 `p × log_2(4)` 꼴로 쓰라고 한다. 실제 12칸 정답은 `log _ 2 ( 4 ^ 2 ) = 2 × 2`다. 지시에 맞춰 `2 × log_2(4)`를 우변에 적으면 전체 식이 17칸이고 토큰 일치 채점에서도 다른 답이 된다. 힌트와 해설의 계산은 정확하다.

`given`을 “진수의 지수를 로그 앞으로 내리세요. 오른쪽은 원래 지수와 계산한 로그값의 곱으로 적고, 그 곱은 계산하지 마세요.”로 바꾼다. 해설의 중간 단계 `2 × log_2(4)`는 유지하면 된다. [템플릿](curriculum-spec.json#L4981) · [채점](../src/engine/signal.ts#L9)

### 2. 아래첨자 검사에서 로그·수열의 구조를 확인하지 않음

대수 6종의 정답과 키패드에 `_`가 들어갔다. 검증기에는 이항 연산자로 추가돼 `a _ _ n` 같은 연속 연산자는 거절한다. 그러나 `log 2 ( 8 ) = 1 + 2`, `2 _ 3 + 4 = 1 2 3`, `a _ √ 2 = 1 + 2 3`도 실제로 통과한다. `log _ 1 ( 8 ) = 1 + 2`와 `log _ 2 ( 0 ) = 1 + 2` 역시 통과해 밑과 진수의 제약이 적용되지 않는다.

직접 출제에서 `log _ 밑 ( 진수 )`와 `a _ n`·`a _ ( n + 1 )`의 구조를 확인한다. 아래첨자를 붙일 수 있는 대상과 괄호 안 인덱스의 범위를 검사하고, 수치가 확정되는 로그는 밑이 양수·1 이외이고 진수가 양수인지 확인한다. 올바른 6종과 위 반례를 함께 테스트한다. [검증기](../src/engine/highschool.ts#L238) · [출제 호출부](../src/ui/MultiplayerHub.tsx#L274)

### 3. 직접 출제에서 분포 괄호 및 모수 검사가 불완전함

현재도 아래 식이 통과한다. 직접 출제와 1:1 호스트 수락에서 같은 검증기를 사용한다.

| 실제로 통과한 입력 | 문제 |
|---|---|
| `X~N(0,−1)`, `X~N(0,(0))`, `X~N(0,1−1)` | 음수 또는 0인 분산 |
| `X~B(0,1/2)`, `X~B(3,3/2)` | 게임 교과 표기에서 양의 정수인 시행 횟수와 0~1인 확률 조건을 벗어남 |
| `X~N(0,1)+(2)` | 분포 괄호가 끝난 뒤 붙은 별도 연산까지 인자에 포함됨 |

분포를 둘러싼 괄호의 짝이 식 끝에서 닫히는지와 최상위 쉼표를 검사한다. 수치 모수는 이미 지원하는 수식 범위에서 값을 확인하고, 기호 모수는 해당 조건을 명시한다. 기존의 `~` 두 개, 분산 `0^2` 거절 테스트와 별도로 위 사례를 고정한다. [분포 검사](../src/engine/highschool.ts#L325) · [1:1 수락](../src/multiplayer/useRoom.ts#L364)

### 4. 이전의 `lim(n→0)`가 직접 출제에서 계속 선택됨

자동 문제는 P0 절의 교체로 해결됐지만 두 미적분의 키패드와 구문 허용 목록에 `lim(n→0)`가 남아 있다. 미적분Ⅱ 직접 출제에서 `lim(n→0) ( 2 n + 1 ) = 1`을 입력하면 여전히 통과한다. 실변수라는 단서 없이 자연수 수열의 극한으로 내면 성립하지 않는다. 두 과목 키패드에서 해당 키를 제거하고 수열에는 `lim(n→∞)`를 쓴다. 미적분Ⅰ에서는 현재 정답에 쓰지 않는 `lim(n→∞)`도 직접 출제에서 필요한지 재검토한다. [키패드 데이터](curriculum-spec.json) · [극한 렌더러](../src/ui/MathToken.tsx#L3)

## 수정사항 반영표

| 요청 사항 | 결과 |
|---|---|
| 공통수학1 이차부등식 2종 | **확인.** `common-1.quad-ineq-zero` 35행은 `a>0,b>0`에서 해가 `0<x<b`다. `common-1.quad-ineq-two` 36행은 `a<b`에서 해가 `a<x<b`다. 두 경계는 엄격 부등호로 제외된다. 각각 9칸과 12칸이다. [한 근이 0](curriculum-spec.json#L1533) · [두 양근](curriculum-spec.json#L1715) |
| 행렬 삭제 및 공통수학1 키 정리 | **확인.** 행렬 단원과 두 행렬 템플릿, 해당 키 `A`·`B`·`,`가 공통수학1에서 빠졌다. 숫자 포함 25키이며 현재 정답에 쓰이지 않는 공통수학1 기호는 없다. 교과 본래의 행렬 영역은 현재 게임의 출제 범위에서 빠졌다. |
| 대수 로그 3종·수열 3종 | **데이터 확인, 검사 부분 반영.** `log-definition`·`log-power-rule`·`inverse-exponential` 78행과 `arithmetic-term`·`geometric-term`·`geometric-recursion` 46행에서 각각 `log _`, `a _`가 쓰인다. `a _ ( n + 1 )`도 정상 입력된다. 키패드와 도움말에 `_`가 있고 앱은 입력 그대로 표시한다. 로그 지시와 직접 출제의 남은 문제는 P1에 기록했다. [도움말](../src/App.tsx#L617) · [렌더러](../src/ui/MathToken.tsx#L82) |
| 부정적분 괄호 생략 | **확인.** 미적분Ⅰ 3종·12행, 미적분Ⅱ 2종·16행의 `given`에서 피적분함수 괄호 생략을 안내한다. 정답은 `∫ … dx = … + C` 형식이고 앱 도움말에도 반영됐다. [미적분Ⅰ 예시](curriculum-spec.json#L6957) · [미적분Ⅱ 예시](curriculum-spec.json#L10026) |
| 기하 내적 9칸·한 자리 결과 | **확인.** `geometry.vector-dot-distrib` 26행은 모두 `x⃗ · ( u⃗ + v⃗ ) = s` 9칸이다. 두 내적을 각각 더한 값이 벡터를 먼저 더한 뒤 내적한 값과 같고, 우변은 5~9 중 숫자 한 토큰이다. [템플릿](curriculum-spec.json#L12954) |
| 역함수 위첨자·함수 간격 | **코드와 HTML 확인.** `f⁻¹(x)`의 `−1`은 `sup`로 분리하고 위로 올린다. `f(x)`와 `f′(x)`는 함수명·프라임·인자에 각각 간격을 준다. 앱의 개별 타일, 키패드, 정답 표시가 같은 렌더러를 쓴다. [마크업](../src/ui/MathToken.tsx#L150) · [CSS](../src/index.css#L751) |
| 시그마 비겹침·벡터 중앙 정렬 | **배치 구현 확인.** 시그마 상한·기호·하한은 각각 세로 행으로 분리되고 행 사이에 1.5px 간격이 있다. 벡터 화살표는 글자 폭의 52% 위치에서 자기 폭의 절반만큼 되돌려 중앙 근처에 정렬한다. 폰트별 실제 글리프끼리 겹치는지는 미확인이다. [시그마](../src/index.css#L818) · [벡터](../src/index.css#L884) |
| 스마트폰 폭과 좌측 순번 | **구조 확인.** `PlayBoard`의 제출·입력 행에서 왼쪽 순번이 제거됐다. 풀이판과 직접 출제·1:1 미리보기는 폭 100%에서 `minmax(0,1fr)`을 열 수만큼 반복한다. 640px 이하 11~13칸은 작은 간격과 글씨를 적용한다. 화면에서 칸 밖으로 나간 글리프가 잘리는지는 미확인이다. [풀이판](../src/ui/PlayBoard.tsx#L299) · [직접 출제](../src/ui/MultiplayerHub.tsx#L816) · [1:1 미리보기](../src/ui/MultiplayerHub.tsx#L1006) · [모바일 CSS](../src/index.css#L3214) |

## P2 — 엣지 케이스와 정리

- **적분 기호와 짝 검사.** `∫ 2 x = x ^ 2 + C`는 `dx`가 없는데 직접 출제 검사를 통과한다. 공통수학2의 `{ ( 1 } ) = { 1 }`도 소괄호와 중괄호의 깊이를 따로 세기 때문에 통과한다. 괄호 종류를 스택으로 확인하고, 부정적분의 피적분 범위를 닫는 `dx`를 확인한다. 직접 출제에서도 괄호 생략을 강제할지는 별도 규칙이다. 현재 `∫ ( 2 x ) dx = x ^ 2 + C`는 직접 출제에서 허용되고 수식 자체도 맞다. [구문 검사](../src/engine/highschool.ts#L238)
- **지원하지 않는 정확 길이.** `generateHighSchoolPuzzle('geometry', () => 0.1, undefined, 12)`는 실제로 10칸을 반환한다. 새 1:1 방은 선택 과목의 길이 목록을 확인하므로 해당 경로는 정상이다. 엔진을 직접 쓰거나 예전 방 설정을 복원할 경우 `exactLength`를 보장한다고 가정하면 미리보기와 제출 길이가 어긋날 수 있다. 미지원 길이의 오류나 대체 결과를 호출부에 구분해 돌려준다. [생성기](../src/engine/highschool.ts#L150) · [새 방 길이 지정](../src/ui/MultiplayerHub.tsx#L184)
- **표준정규분포 8칸.** `X ~ N ( 0 , 1 )`은 올바른 표기지만 고등수학의 기본 9~13칸 범위에서 거절된다. 현재 자동 템플릿의 `1^2`는 조건에 제곱 꼴을 유지하라고 써 있어 채점과 일치한다. 표준형을 직접 입력하게 할 때는 확률과 통계의 허용 길이와 1:1 선택 범위를 함께 바꾼다. [길이 검사](../src/engine/highschool.ts#L238)
- **지시 문구.** `common-1.vieta-equation`의 `[2,2,4,4]`, `[3,3,6,9]`는 각각 중근을 갖는 올바른 이차방정식이다. “두 실근의 합”에 “중근은 두 번 셉니다”를 붙인다. `common-1.imaginary-square`의 “1가 됩니다”는 “계산 결과는 1입니다” 형태로 바꾼다. `common-2.perpendicular-line`의 “점 (1, 1)를”은 “좌표가 (1, 1)인 점을”로 바꾸고, `geometry.plane-normal` 해설의 “법선벡터와 점의 내적”은 “법선벡터와 점의 위치벡터의 내적”으로 정확히 쓴다.
- **검사 범위.** 기존 테스트의 카탈로그 크기는 하한만 확인하고 문구 치환은 과목별 표본을 검사한다. 전체 행에서 과목별 선언 집계, 예시, 정답·문구 치환을 비교하고 위 구문 반례를 고정하면 이번 변경을 재현하기 쉽다. [테스트](../src/engine/highschool.test.ts#L34)

## 검산 범위 목록

템플릿 ID의 접두사는 각 줄의 과목 ID다. 괄호 안은 검산한 튜플 수다.

- **공통수학1 `common-1`** — `distribution` (9), `poly-expand-plus` (8), `poly-division` (36), `quadratic-poly` (25), `factor-poly` (36) / `imaginary-square` (5), `conjugate-product` (7), `vieta-equation` (11), `quad-ineq-zero` (35), `quad-ineq-two` (36) / `permutation-two` (7), `combination-two` (7), `perm-factorial` (27).
- **공통수학2 `common-2`** — `circle-origin` (8), `circle-shift-x` (18), `perpendicular-line` (36), `point-slope` (36), `reflect-line` (30) / `set-union` (30), `set-intersection` (30) / `inverse-linear-minus` (36), `composition-quadratic` (36), `inverse-rational` (30), `rational-graph` (32), `radical-graph` (36).
- **대수 `algebra`** — `rational-exponent-root` (5), `divide-powers` (36), `log-definition` (40), `log-power-rule` (8), `inverse-exponential` (30) / `sine-period` (4), `cosine-law` (9), `tangent-period` (8) / `arithmetic-term` (30), `geometric-term` (8), `sigma-linear` (8), `sigma-geometric` (1), `sigma-odd` (1), `geometric-recursion` (8).
- **미적분Ⅰ `calculus-1`** — `limit-x0-poly` (9), `limit-x0-cancel` (8), `limit-xinf-ratio` (36) / `diff-linear-prop` (30), `diff-power-rule` (7), `diff-quadratic` (3), `product-rule` (3), `fprime-poly` (30), `tangent-line` (3) / `integral-linear` (3), `integral-square` (2), `integral-power` (7).
- **확률과 통계 `probability`** — `binomial-coeff` (10), `comb-symmetry` (31), `repeated-permutation` (8), `repeated-combination` (17), `pascal` (27), `identical-arrangements` (8) / `complement-identity` (1), `independence-cond` (2), `multiplication-rule` (8), `independent-trials-all` (9) / `binomial-dist` (40), `normal-dist` (41), `binomial-variance` (1), `linear-mean` (36), `linear-variance` (18).
- **미적분Ⅱ `calculus-2`** — `limit-ninf-ratio` (36), `limit-geometric-seq` (8), `series-geometric-half` (9), `series-geometric-recip` (7) / `limit-xinf-exp-recip` (30), `limit-exp-def` (8), `limit-ln-def` (8), `trig-chain-deriv` (8), `log-scale-chain` (8), `log-power-chain` (8), `reciprocal-derivative` (9) / `exponential-primitive` (8), `log-primitive` (8).
- **기하 `geometry`** — `parabola-x` (18), `parabola-y` (18), `parabola-tangent` (8), `ellipse` (42), `hyperbola` (42) / `sphere-origin` (2), `space-midpoint-vec` (30) / `plane-normal` (36), `vector-add-2d` (30), `vector-sub-3d` (27), `vector-scale-3d` (26), `vector-linear-comb` (28), `vector-dot-distrib` (26), `vector-orthogonal-equal-norm` (4).
