# 테라리움 데몬 — Unity 데스크톱 오버레이 클라이언트 (3주차)

화면 하단 15%에 붙는 투명 창에서 6×4 테라리움을 배치하고, 서버와 동기화하고, 침공 결과를 30초 리플레이로 봅니다.
씬이나 프리팹 없이 코드만으로 화면을 만들기 때문에, 이 폴더를 Unity 프로젝트의 `Assets/` 아래에 넣으면 바로 동작합니다.

## 설치
1. Unity Hub에서 Unity 6 새 프로젝트를 만듭니다. 투명 창은 **Built-In Render Pipeline** 템플릿(예: "2D (Built-In Render Pipeline)")이 가장 간단합니다.
2. 이 `TerrariumDaemon` 폴더를 `Assets/TerrariumDaemon`으로 복사합니다.
3. 메뉴 **Terrarium Daemon → Apply Overlay Player Settings**를 한 번 누릅니다 (창 모드, 백그라운드 실행, D3D11, flip-model 스왑체인 끄기).
4. 에디터에서 Play를 누르면 일반 창으로 실행됩니다. 투명 오버레이는 Windows 빌드에서만 적용됩니다.
5. Windows로 빌드한 뒤 서버 주소를 넘겨 실행합니다: `"Terrarium Daemon.exe" -server http://localhost:3001` (한 번 넘기면 저장됨, 기본값은 localhost:3001).

URP 템플릿을 쓴다면 투명도가 유지되도록 URP Asset에서 HDR을 끄고 카메라 Post Processing을 끄세요.

## 조작
- 내 테라리움 칸 **좌클릭**: 빈칸 → 생산(생) → 포식(포) → 방어(방) → 빈칸
- **우클릭**: 레벨 1~10 순환
- 배치를 바꾸면 2초 뒤, 그리고 10분마다 자동 동기화 (기획서: 10분 주기 + 배치 변경 시점)
- **침공**: ±15% 전투력 상대와 전투 후 리플레이 자동 재생 · **우편함**: 보상(보기/받기), 방어 기록(보기)
- UI 바깥은 클릭이 바탕화면으로 통과합니다. 오른쪽 끝 **×**로 종료합니다(작업 표시줄에 버튼이 없음).

## 구조
| 경로 | 내용 |
| --- | --- |
| `Runtime/Shared/BattleEngine.cs` | 서버 `src/shared/battle.ts`의 C# 포트. UnityEngine 참조 금지(asmdef `noEngineReferences`) |
| `Runtime/Net/` | REST 클라이언트(UnityWebRequest)와 DTO |
| `Runtime/Client/TerrariumApp.cs` | 앱 전체: 자동 생성, 동기화 주기, 화면 구성 |
| `Runtime/Client/DesktopOverlayWindow.cs` | Win32 투명·항상 위·클릭 통과 창 |
| `Runtime/Client/ReplayPlayer.cs` | 시드 + 당시 보드로 전투를 로컬 재계산해 30초 연출 |
| `Editor/OverlayPlayerSettings.cs` | 빌드 설정 메뉴 |
| `Tests/EditMode/` | 서버 엔진이 만든 골든 데이터와 C# 엔진 결과 비교 |

## 서버와 결과가 같은지 확인
Window → General → Test Runner → EditMode → Run All. 서버 엔진 규칙을 바꾸면 서버 폴더에서
`npm run golden > client-unity/TerrariumDaemon/Tests/EditMode/battle-golden.json`으로 골든 데이터를 다시 만들고
`BattleEngine.cs`를 같이 고친 뒤 이 테스트가 통과해야 합니다. 주의: JavaScript `Math.round`와 C# `Math.Round`는 반올림 방식이 달라서
엔진은 `BattleEngine.JsRound`만 씁니다.
