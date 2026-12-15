using System;
using System.Collections.Generic;
using System.Threading.Tasks;
using UnityEngine;
using UnityEngine.EventSystems;
using UnityEngine.UI;
using TerrariumDaemon.Net;
using TerrariumDaemon.Shared;

namespace TerrariumDaemon.Client
{
    /// <summary>
    /// The whole desktop client. Drop this on any GameObject, or let it create itself in any scene.
    /// Server URL: command line "-server http://host:3001", else PlayerPrefs "td.server", else localhost.
    /// </summary>
    public class TerrariumApp : MonoBehaviour
    {
        public static bool AutoBootstrap = true;

        [Tooltip("Overrides the server URL when not empty.")] public string serverUrl = "";
        [Tooltip("Seconds between automatic snapshot syncs (spec: 10 minutes).")] public float syncIntervalSeconds = 600f;
        [Tooltip("Delay after an edit before syncing the new arrangement.")] public float syncAfterEditSeconds = 2f;

        const string PrefServer = "td.server", PrefUser = "td.userId", PrefBoard = "td.board";
        const float RefW = 1920, RefH = 162;

        TerrariumApiClient _api;
        string _userId;
        TerrariumBoard _board;
        InboxResponse _inbox;
        float _nextSyncAt, _editSyncAt = -1;
        bool _busy;

        BoardGrid _myGrid;
        ReplayPlayer _replay;
        Text _status, _resources, _inboxTitle;
        Transform _inboxRoot;
        readonly List<GameObject> _inboxRows = new List<GameObject>();

        [RuntimeInitializeOnLoadMethod(RuntimeInitializeLoadType.AfterSceneLoad)]
        static void AutoStart()
        {
            if (AutoBootstrap && FindAnyObjectByType<TerrariumApp>() == null)
                new GameObject("TerrariumDaemon").AddComponent<TerrariumApp>();
        }

        void Awake()
        {
            Application.runInBackground = true;
            Application.targetFrameRate = 30; // a desktop daemon should stay light
            QualitySettings.vSyncCount = 0;

            _api = new TerrariumApiClient(ResolveServerUrl());
            _userId = PlayerPrefs.GetString(PrefUser, "");
            if (string.IsNullOrEmpty(_userId))
            {
                _userId = "player-" + Guid.NewGuid().ToString("N").Substring(0, 10);
                PlayerPrefs.SetString(PrefUser, _userId);
            }
            _board = LoadBoard();

            SetupCamera();
            if (GetComponent<DesktopOverlayWindow>() == null) gameObject.AddComponent<DesktopOverlayWindow>();
            BuildUi();
        }

        async void Start()
        {
            RenderMyBoard();
            await SyncNow();
            await RefreshInbox();
            _nextSyncAt = Time.unscaledTime + syncIntervalSeconds;
        }

        async void Update()
        {
            if (_busy) return;
            if (_editSyncAt > 0 && Time.unscaledTime >= _editSyncAt) { _editSyncAt = -1; await SyncNow(); }
            else if (Time.unscaledTime >= _nextSyncAt) { _nextSyncAt = Time.unscaledTime + syncIntervalSeconds; await SyncNow(); }
        }

        string ResolveServerUrl()
        {
            if (!string.IsNullOrEmpty(serverUrl)) return serverUrl;
            var args = Environment.GetCommandLineArgs();
            for (int i = 0; i < args.Length - 1; i++)
                if (args[i] == "-server") { PlayerPrefs.SetString(PrefServer, args[i + 1]); return args[i + 1]; }
            return PlayerPrefs.GetString(PrefServer, "http://localhost:3001");
        }

        static TerrariumBoard LoadBoard()
        {
            var json = PlayerPrefs.GetString(PrefBoard, "");
            if (!string.IsNullOrEmpty(json))
            {
                try
                {
                    var b = JsonUtility.FromJson<TerrariumBoard>(json);
                    if (b != null && BattleEngine.ValidateBoard(b).Count == 0) return b;
                }
                catch (ArgumentException) { }
            }
            return UnitTemplates.Starter();
        }

        void SaveBoard()
        {
            PlayerPrefs.SetString(PrefBoard, JsonUtility.ToJson(_board));
            PlayerPrefs.Save();
        }

        static void SetupCamera()
        {
            var cam = Camera.main;
            if (cam == null)
            {
                cam = new GameObject("Main Camera").AddComponent<Camera>();
                cam.tag = "MainCamera";
            }
            cam.clearFlags = CameraClearFlags.SolidColor;
            cam.backgroundColor = new Color(0, 0, 0, 0); // alpha 0 => see-through overlay
            cam.allowHDR = false;
            cam.allowMSAA = false;
        }

        // ---------------- UI ----------------

        void BuildUi()
        {
            Ui.EnsureEventSystem();
            var canvasGo = new GameObject("TerrariumCanvas", typeof(Canvas), typeof(CanvasScaler), typeof(GraphicRaycaster));
            canvasGo.transform.SetParent(transform, false);
            canvasGo.GetComponent<Canvas>().renderMode = RenderMode.ScreenSpaceOverlay;
            var scaler = canvasGo.GetComponent<CanvasScaler>();
            scaler.uiScaleMode = CanvasScaler.ScaleMode.ScaleWithScreenSize;
            scaler.referenceResolution = new Vector2(RefW, RefH);
            scaler.screenMatchMode = CanvasScaler.ScreenMatchMode.MatchWidthOrHeight;
            scaler.matchWidthOrHeight = 1f; // keep the strip's height, let the width breathe
            var root = canvasGo.transform;

            // 1) My terrarium: 6×4 placement
            const float cell = 30, gap = 3;
            float gw = BoardGrid.Width(cell, gap), gh = BoardGrid.Height(cell, gap);
            var mine = Ui.Panel(root, "MyTerrarium", 8, 4, gw + 16, RefH - 8, Ui.PanelBg).transform;
            Ui.Label(mine, "내 테라리움  (좌클릭: 역할 · 우클릭: 레벨)", 8, RefH - 26, gw, 16, 11);
            _myGrid = new BoardGrid(mine, 8, 8, cell, gap, true, false, OnCellClicked);

            // 2) Replay arena
            float arenaX = gw + 32;
            float arenaW = BoardGrid.Width(24, 2) * 2 + 40 + 16;
            var arena = Ui.Panel(root, "Replay", arenaX, 4, arenaW, RefH - 8, Ui.PanelBg).transform;
            _replay = gameObject.AddComponent<ReplayPlayer>();
            _replay.Build(arena, 8, 6);

            // 3) Status + actions
            float statusX = arenaX + arenaW + 8;
            var status = Ui.Panel(root, "Status", statusX, 4, 250, RefH - 8, Ui.PanelBg).transform;
            _resources = Ui.Label(status, "", 10, 96, 230, 52, 13, TextAnchor.UpperLeft);
            _resources.verticalOverflow = VerticalWrapMode.Overflow;
            _status = Ui.Label(status, "연결 중…", 10, 52, 230, 40, 11, TextAnchor.UpperLeft);
            _status.horizontalOverflow = HorizontalWrapMode.Wrap;
            Ui.MakeButton(status, "동기화", 10, 10, 70, 30, () => Run(SyncNow));
            Ui.MakeButton(status, "침공", 88, 10, 70, 30, () => Run(Raid));
            Ui.MakeButton(status, "우편함", 166, 10, 74, 30, () => Run(RefreshInbox));

            // 4) Inbox
            float inboxX = statusX + 258;
            var inbox = Ui.Panel(root, "Inbox", inboxX, 4, 380, RefH - 8, Ui.PanelBg).transform;
            _inboxTitle = Ui.Label(inbox, "우편함", 10, RefH - 30, 300, 18, 12);
            _inboxRoot = inbox;

            // 5) Quit (the overlay has no title bar or taskbar button)
            Ui.MakeButton(root, "×", inboxX + 388, RefH - 30, 26, 26, Application.Quit);
        }

        void RenderMyBoard()
        {
            _myGrid.ShowBoard(_board);
            SetResources(0, 0, BattleEngine.ComputePowerRating(_board));
        }

        void OnCellClicked(CellView cell, PointerEventData.InputButton button)
        {
            var existing = _board.units.Find(u => u.x == cell.X && u.y == cell.Y);
            if (button == PointerEventData.InputButton.Left)
            {
                // empty → PRODUCER → PREDATOR → GUARDIAN → empty
                int next = existing == null ? 0 : Array.IndexOf(Roles.All, existing.role) + 1;
                int level = existing != null ? existing.level : 1;
                _board.units.Remove(existing);
                if (next < Roles.All.Length) _board.units.Add(UnitTemplates.Create(Roles.All[next], level, cell.X, cell.Y));
            }
            else if (button == PointerEventData.InputButton.Right && existing != null)
            {
                int level = existing.level % UnitTemplates.MaxLevel + 1;
                _board.units[_board.units.IndexOf(existing)] = UnitTemplates.Create(existing.role, level, cell.X, cell.Y);
            }
            else return;

            if (_board.units.Count == 0) _board.units.Add(UnitTemplates.Create(Roles.Producer, 1, cell.X, cell.Y)); // server needs ≥1 unit
            SaveBoard();
            _myGrid.ShowBoard(_board);
            SetStatus("배치 변경됨, 곧 동기화해요 (예상 전투력 " + BattleEngine.ComputePowerRating(_board) + ")");
            _editSyncAt = Time.unscaledTime + syncAfterEditSeconds; // spec: sync on arrangement change
        }

        // ---------------- server calls ----------------

        async void Run(Func<Task> action)
        {
            if (_busy) return;
            await action();
        }

        async Task Guard(string what, Func<Task> body)
        {
            _busy = true;
            try { await body(); }
            catch (ApiException e) { SetStatus(what + " 실패: " + Explain(e)); }
            catch (Exception e) { SetStatus(what + " 실패: " + e.Message); Debug.LogException(e); }
            finally { _busy = false; }
        }

        static string Explain(ApiException e)
        {
            switch (e.Code)
            {
                case "NO_OPPONENT_IN_RANGE": return "전투력 ±15% 안에 상대가 없어요";
                case "SNAPSHOT_NOT_FOUND": return "먼저 동기화가 필요해요";
                case "ALREADY_CLAIMED_OR_NOT_FOUND": return "이미 받은 보상이에요";
                case "INVALID_BOARD": return "배치가 올바르지 않아요";
                default: return e.Status == 0 ? "서버에 연결할 수 없어요" : e.Code;
            }
        }

        void SetStatus(string s) { if (_status != null) _status.text = s; }

        void SetResources(long biomass, long spores, int power)
        {
            _resources.text = "바이오매스 " + biomass.ToString("N0") + "\n포자 " + spores.ToString("N0") + "\n전투력 " + power;
        }

        Task SyncNow() => Guard("동기화", async () =>
        {
            var problems = BattleEngine.ValidateBoard(_board);
            if (problems.Count > 0) { SetStatus("배치 오류: " + problems[0]); return; }
            var r = await _api.Sync(_userId, _board);
            SetResources(r.totals.biomass, r.totals.spores, r.powerRating);
            var y = r.offlineYield;
            SetStatus(y.elapsedSeconds > 60
                ? "방치 정산: " + (y.elapsedSeconds / 60) + "분 동안 바이오매스 +" + y.biomassEarned + ", 포자 +" + y.sporesEarned +
                  (y.biomassUpkeep > 0 ? " (포식자 유지비 " + y.biomassUpkeep + ")" : "")
                : "동기화 완료 · " + _userId);
        });

        Task Raid() => Guard("침공", async () =>
        {
            var r = await _api.Raid(_userId);
            SetStatus((r.outcome.winnerSide == Sides.Attacker ? "침공 성공" : "침공 실패") + " · 상대 전투력 " + r.defenderPower);
            await LoadInbox();
            var replay = _inbox.unclaimedBattles.Find(b => b.battleId == r.battleId);
            if (replay != null) PlayReplay(replay, true);
        });

        Task RefreshInbox() => Guard("우편함", LoadInbox);

        async Task LoadInbox()
        {
            _inbox = await _api.Inbox(_userId);
            RenderInbox();
        }

        void RenderInbox()
        {
            foreach (var row in _inboxRows) Destroy(row);
            _inboxRows.Clear();
            if (_inbox == null) return;
            _inboxTitle.text = "우편함 · 보상 " + _inbox.unclaimedBattles.Count + " · 방어 기록 " + _inbox.defenseReports.Count;

            var rows = new List<KeyValuePair<BattleReplay, bool>>();
            foreach (var b in _inbox.unclaimedBattles) rows.Add(new KeyValuePair<BattleReplay, bool>(b, true));
            foreach (var b in _inbox.defenseReports) rows.Add(new KeyValuePair<BattleReplay, bool>(b, false));

            const int maxRows = 4;
            for (int i = 0; i < rows.Count && i < maxRows; i++)
            {
                var b = rows[i].Key;
                bool mine = rows[i].Value;
                float y = RefH - 62 - i * 30;
                var row = Ui.Panel(_inboxRoot, "Row", 8, y, 364, 26, new Color(1, 1, 1, 0.05f));
                row.raycastTarget = false;
                _inboxRows.Add(row.gameObject);
                string text = mine
                    ? (b.winnerSide == Sides.Attacker ? "승리" : "패배") + " vs " + b.defenderId + " · +" + b.reward.biomass + "/" + b.reward.spores
                    : "방어 " + (b.winnerSide == Sides.Defender ? "성공" : "실패") + " vs " + b.attackerId;
                Ui.Label(row.transform, text, 6, 0, 220, 26, 11);
                Ui.MakeButton(row.transform, "보기", 236, 2, 56, 22, () => PlayReplay(b, mine));
                if (mine) Ui.MakeButton(row.transform, "받기", 298, 2, 60, 22, () => Run(() => Claim(b)));
            }
        }

        void PlayReplay(BattleReplay b, bool mine)
        {
            string title = mine ? "나 → " + b.defenderId : b.attackerId + " → 나";
            _replay.Play(title, b.attackerBoard, b.defenderBoard, b.rngSeed, b.winnerSide);
        }

        Task Claim(BattleReplay b) => Guard("보상 수령", async () =>
        {
            var r = await _api.Claim(_userId, b.battleId);
            SetResources(r.totals.biomass, r.totals.spores, BattleEngine.ComputePowerRating(_board));
            SetStatus("보상 수령: 바이오매스 +" + r.biomass + ", 포자 +" + r.spores);
            await LoadInbox();
        });
    }
}
