using System;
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

        const string PrefServer = "td.server", PrefBoard = "td.board";
        string UserKey => "td.userId@" + _serverBase;
        string TokenKey => "td.authToken@" + _serverBase;
        const float RefW = 1920, RefH = 162;

        TerrariumApiClient _api;
        string _userId, _authToken, _serverBase;
        long _biomass, _spores;
        int _boardRevision;
        TerrariumBoard _board;
        enum Meal { None, Decomposer, Unit }
        SoilState _soil;
        CareState _care = new CareState { level = 1 };
        PlayerProgress _progress;
        string _selectedId;
        float _raidReadyAt;
        int _lastCountdown = -1;
        Text _soilLabel, _balanceLabel, _dailyLabel, _targetLabel, _raidLabel;
        InboxResponse _inbox;
        float _nextSyncAt, _editSyncAt = -1;
        bool _busy, _starting = true;

        BoardGrid _myGrid;
        ReplayPlayer _replay;
        SoundEffects _sfx;
        Text _status, _resources;
        Button _rewardsTab, _defenseTab, _claimAll;
        ScrollRect _inboxScroll;
        bool _showRewards = true;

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

            _serverBase = NormalizeServer(ResolveServerUrl());
            _api = new TerrariumApiClient(_serverBase);
            LoadCredentials();
            _board = LoadBoard();

            SetupCamera();
            if (!TryGetComponent(out _sfx)) _sfx = gameObject.AddComponent<SoundEffects>();
            if (GetComponent<DesktopOverlayWindow>() == null) gameObject.AddComponent<DesktopOverlayWindow>();
            BuildUi();
        }

        async void Start()
        {
            _nextSyncAt = Time.unscaledTime + syncIntervalSeconds;
            _myGrid.ShowBoard(_board);
            SetResources(_biomass, _spores, BattleEngine.ComputePowerRating(_board));
            await SyncBoard();
            // A rejected board can still have inbox rewards that cover the shortfall.
            if (!string.IsNullOrEmpty(_authToken)) await RefreshInbox();
            _starting = false;
        }

        async void Update()
        {
            int remaining = Mathf.Max(0, Mathf.CeilToInt(_raidReadyAt - Time.realtimeSinceStartup));
            if (remaining != _lastCountdown && _raidLabel != null)
            {
                _lastCountdown = remaining;
                _raidLabel.text = remaining > 0 ? remaining + "초" : "침공";
            }
            if (_starting || _busy) return;
            if (_editSyncAt > 0 && Time.unscaledTime >= _editSyncAt) { _editSyncAt = -1; await SyncBoard(); }
            else if (Time.unscaledTime >= _nextSyncAt) { _nextSyncAt = Time.unscaledTime + syncIntervalSeconds; await SyncBoard(); }
        }

        string ResolveServerUrl()
        {
            if (!string.IsNullOrEmpty(serverUrl)) return serverUrl;
            var args = Environment.GetCommandLineArgs();
            for (int i = 0; i < args.Length - 1; i++)
                if (args[i] == "-server") { PlayerPrefs.SetString(PrefServer, args[i + 1]); return args[i + 1]; }
            return PlayerPrefs.GetString(PrefServer, "http://localhost:3001");
        }

        static string NormalizeServer(string value)
        {
            string url = (value ?? "").Trim();
            if (Uri.TryCreate(url, UriKind.Absolute, out var uri))
                url = uri.AbsoluteUri;
            return url.TrimEnd('/');
        }

        void LoadCredentials()
        {
            _userId = PlayerPrefs.GetString(UserKey, "");
            if (!string.IsNullOrEmpty(_userId))
            {
                _authToken = PlayerPrefs.GetString(TokenKey, "");
                return;
            }

            // Legacy keys remain read-only so another server can still migrate its own account.
            string legacyServer = NormalizeServer(PlayerPrefs.GetString("td.authServer", ""));
            string legacyUser = PlayerPrefs.GetString("td.userId", "");
            bool sameServer = legacyServer.Length > 0 && legacyServer == _serverBase;
            if (!string.IsNullOrEmpty(legacyUser) && (legacyServer.Length == 0 || sameServer))
            {
                _userId = legacyUser;
                if (sameServer) _authToken = PlayerPrefs.GetString("td.authToken", "");
            }
            else
            {
                _userId = "player-" + Guid.NewGuid().ToString("N").Substring(0, 10);
            }
            SaveCredentials();
        }

        void SaveCredentials()
        {
            PlayerPrefs.SetString(UserKey, _userId);
            if (string.IsNullOrEmpty(_authToken)) PlayerPrefs.DeleteKey(TokenKey);
            else PlayerPrefs.SetString(TokenKey, _authToken);
            PlayerPrefs.Save();
        }

        static TerrariumBoard LoadBoard()
        {
            var json = PlayerPrefs.GetString(PrefBoard, "");
            if (!string.IsNullOrEmpty(json))
            {
                try
                {
                    var b = JsonUtility.FromJson<TerrariumBoard>(json);
                    if (b?.units != null && !b.units.Exists(unit => unit == null))
                    {
                        b = UnitRules.HydrateBoard(b);
                        if (BattleEngine.ValidateBoard(b).Count == 0) return b;
                    }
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

        static void ApplyPanelBackground(Transform panel, string bgName)
        {
            var bg = TerrariumAssets.BackgroundSprite(bgName);
            if (bg == null) return;

            var background = new GameObject("Background", typeof(RectTransform), typeof(Image));
            var rect = (RectTransform)background.transform;
            rect.SetParent(panel, false);
            rect.SetAsFirstSibling();
            rect.anchorMin = Vector2.zero;
            rect.anchorMax = Vector2.one;
            rect.offsetMin = rect.offsetMax = Vector2.zero;

            var image = background.GetComponent<Image>();
            image.raycastTarget = false;
            image.sprite = bg;
            image.color = new Color(0.70f, 0.78f, 0.72f, 0.38f);
        }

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
            ApplyPanelBackground(mine, "bg_moss_cave");
            Ui.Label(mine, "내 테라리움  (좌클릭: 역할 · 우클릭: 레벨)", 8, RefH - 26, gw, 16, 11);
            _myGrid = new BoardGrid(mine, 8, 8, cell, gap, true, false, OnCellClicked);

            // 2) Replay arena
            float arenaX = gw + 32;
            float arenaW = BoardGrid.Width(24, 2) * 2 + 40 + 16;
            var arena = Ui.Panel(root, "Replay", arenaX, 4, arenaW, RefH - 8, Ui.PanelBg).transform;
            ApplyPanelBackground(arena, "bg_battle_arena");
            _replay = gameObject.AddComponent<ReplayPlayer>();
            _replay.Sfx = _sfx;
            _replay.Build(arena, 8, 6);

            // 3) Status + actions
            float statusX = arenaX + arenaW + 8;
            var status = Ui.Panel(root, "Status", statusX, 4, 250, RefH - 8, Ui.PanelBg).transform;
            _resources = Ui.Label(status, "", 10, 96, 230, 52, 13, TextAnchor.UpperLeft);
            _resources.verticalOverflow = VerticalWrapMode.Overflow;
            _status = Ui.Label(status, "연결 중…", 10, 52, 230, 40, 11, TextAnchor.UpperLeft);
            _status.horizontalOverflow = HorizontalWrapMode.Wrap;
            Ui.MakeButton(status, "동기화", 10, 10, 70, 30, () => Run(SyncBoard));
            _raidLabel = Ui.MakeButton(status, "침공", 88, 10, 70, 30, () => Run(Raid)).GetComponentInChildren<Text>();
            Ui.MakeButton(status, "우편함", 166, 10, 74, 30, () => Run(RefreshInbox));

            // 4) Inbox
            float inboxX = statusX + 258;
            var inbox = Ui.Panel(root, "Inbox", inboxX, 4, 380, RefH - 8, Ui.PanelBg).transform;
            _rewardsTab = Ui.MakeButton(inbox, "보상", 8, 122, 110, 26, () => SelectTab(true));
            _defenseTab = Ui.MakeButton(inbox, "방어", 124, 122, 110, 26, () => SelectTab(false));
            _claimAll = Ui.MakeButton(inbox, "모두 받기", 262, 122, 110, 26, () => Run(ClaimAll));
            _inboxScroll = Ui.VerticalScroll(inbox, 8, 6, 364, 110);
            RenderInbox();

            // 5) Ecosystem
            float ecoX = inboxX + 388;
            var eco = Ui.Panel(root, "Ecosystem", ecoX, 4, 270, RefH - 8, Ui.PanelBg).transform;
            ApplyPanelBackground(eco, "bg_moss_cave");
            _soilLabel = Ui.Label(eco, "", 8, 122, 254, 26, 15);
            _balanceLabel = Ui.Label(eco, "", 8, 96, 254, 24);
            _dailyLabel = Ui.Label(eco, "", 8, 70, 254, 24);
            _targetLabel = Ui.Label(eco, "", 8, 44, 254, 24, 12);
            Ui.MakeButton(eco, "분해자 먹이", 8, 10, 84, 30, () => Run(() => Feed(Meal.Decomposer)));
            Ui.MakeButton(eco, "생물 먹이", 98, 10, 78, 30, () => Run(() => Feed(Meal.Unit)));
            Ui.MakeButton(eco, "계정 복사", 182, 10, 80, 30, CopyAccount);
            RefreshEcosystem();

            // Quit (the overlay has no title bar or taskbar button)
            var quit = Ui.MakeButton(root, "×", 0, 0, 26, 26, Application.Quit).image.rectTransform;
            quit.anchorMin = quit.anchorMax = quit.pivot = new Vector2(1, 1);
            quit.anchoredPosition = new Vector2(-8, -8);

            var mute = Ui.MakeButton(root, "소리", 0, 0, 56, 26, () => _sfx.ToggleMuted());
            var rect = mute.image.rectTransform;
            rect.anchorMin = rect.anchorMax = rect.pivot = Vector2.one;
            rect.anchoredPosition = new Vector2(-40, -8);
            var label = mute.GetComponentInChildren<Text>();
            void RefreshMute()
            {
                label.text = _sfx.Muted ? "음소거" : "소리";
                mute.image.color = _sfx.Muted ? new Color(0.45f, 0.22f, 0.2f, 0.95f) : Ui.ButtonBg;
            }
            mute.onClick.AddListener(RefreshMute);
            RefreshMute();
        }

        void OnCellClicked(CellView cell, PointerEventData.InputButton button)
        {
            var existing = _board.units.Find(u => u.x == cell.X && u.y == cell.Y);
            if (button == PointerEventData.InputButton.Middle && existing != null)
            {
                _selectedId = existing.id;
                RefreshEcosystem();
                return;
            }
            if (button == PointerEventData.InputButton.Left)
            {
                // empty → PRODUCER → PREDATOR → GUARDIAN → empty
                int next = existing == null ? 0 : Array.IndexOf(Roles.All, existing.role) + 1;
                int level = existing != null ? existing.level : 1;
                _board.units.Remove(existing);
                if (next < Roles.All.Length) _board.units.Add(UnitTemplates.Create(Roles.All[next], level, cell.X, cell.Y));
                if (_sfx != null) _sfx.Play("place");
            }
            else if (button == PointerEventData.InputButton.Right && existing != null)
            {
                int level = existing.level % UnitTemplates.MaxLevel + 1;
                _board.units[_board.units.IndexOf(existing)] = UnitTemplates.Create(existing.role, level, cell.X, cell.Y);
                if (_sfx != null) _sfx.Play("upgrade");
            }
            else return;

            if (_board.units.Count == 0) _board.units.Add(UnitTemplates.Create(Roles.Producer, 1, cell.X, cell.Y)); // server needs ≥1 unit
            _boardRevision++;
            _selectedId = _board.units.Find(u => u.x == cell.X && u.y == cell.Y)?.id;
            RefreshEcosystem();
            SaveBoard();
            _myGrid.ShowBoard(_board);
            SetResources(_biomass, _spores, BattleEngine.ComputePowerRating(_board));
            SetStatus("배치 변경됨, 곧 동기화해요");
            _editSyncAt = Time.unscaledTime + syncAfterEditSeconds; // spec: sync on arrangement change
        }

        // ---------------- server calls ----------------

        async void Run(Func<Task> action)
        {
            if (_busy) return;
            await action();
        }

        async Task EnsureAuthenticated()
        {
            if (string.IsNullOrEmpty(_authToken))
            {
                GuestAuthResponse guest;
                try { guest = await _api.RegisterGuest(_userId); }
                catch (ApiException e) when (e.Status == 409 && e.Code == "USER_ALREADY_EXISTS")
                {
                    guest = await _api.RegisterGuest(null);
                }
                if (guest == null || !guest.ok || string.IsNullOrEmpty(guest.userId) || string.IsNullOrEmpty(guest.token))
                    throw new ApiException(0, "INVALID_GUEST_RESPONSE");

                _userId = guest.userId;
                _authToken = guest.token;
                SaveCredentials();
            }
            _api.SetAuthToken(_authToken, _userId);
        }

        async Task Guard(string what, Func<Task> body)
        {
            _busy = true;
            try
            {
                await EnsureAuthenticated();
                try { await body(); }
                catch (ApiException e) when (e.Status == 401 && e.Code == "UNAUTHORIZED")
                {
                    _authToken = null;
                    _api.SetAuthToken(null);
                    SaveCredentials();
                    _inbox = null;
                    _soil = null;
                    _care = new CareState { level = 1 };
                    _progress = null;
                    _raidReadyAt = 0;
                    RefreshEcosystem();
                    RenderInbox();
                    _biomass = _spores = 0;
                    SetResources(_biomass, _spores, BattleEngine.ComputePowerRating(_board));
                    await EnsureAuthenticated();
                    // Never replay a raid or claim under a replacement guest identity.
                    SetStatus("인증 만료로 게스트 재연결 완료 · " + _userId + " · 다시 시도해 주세요");
                }
            }
            catch (ApiException e)
            {
                if (e.Code == "RAID_COOLDOWN") _raidReadyAt = Time.realtimeSinceStartup + e.RetryAfterSeconds;
                if (e.Code == "STALE_MEAL")
                {
                    // Require a plain sync before another meal. Never replay a potentially paid action.
                    _soil = null;
                    RefreshEcosystem();
                }
                SetStatus(what + " 실패: " + Explain(e));
            }
            catch (Exception e) { SetStatus(what + " 실패: " + e.Message); Debug.LogException(e); }
            finally { _busy = false; }
        }

        static string Explain(ApiException e)
        {
            switch (e.Code)
            {
                case "NO_OPPONENT_IN_RANGE": return "매칭 범위 안에 상대가 없어요";
                case "SNAPSHOT_NOT_FOUND": return "먼저 동기화가 필요해요";
                case "ALREADY_CLAIMED_OR_NOT_FOUND": return "이미 받은 보상이에요";
                case "INVALID_BOARD": return "배치가 올바르지 않아요";
                case "STALE_MEAL": return "먹이 기록이 바뀌었어요. 동기화 후 다시 시도하세요";
                case "NO_FOOD": return "먹이를 주려면 양분 2가 필요해요";
                case "INVALID_TARGET": return "생물 배치나 분해자 최대 레벨을 확인하세요";
                case "INSUFFICIENT_RESOURCES": return "자원이 부족해 배치를 적용할 수 없어요 (유닛을 줄이거나 자원을 모아 주세요)";
                case "RAID_COOLDOWN": return e.RetryAfterSeconds > 0
                    ? "침공 쿨다운 중이에요 (" + e.RetryAfterSeconds + "초 남음)" : "침공 쿨다운 중이에요";
                case "RATE_LIMITED": return "요청이 너무 많아요. 잠시 후 다시 시도해 주세요";
                case "UNAUTHORIZED": return "인증이 만료되어 재연결이 필요해요";
                case "FORBIDDEN": return "접근 권한이 없어요";
                default: return e.Status == 0 ? "서버에 연결할 수 없어요" : e.Code;
            }
        }

        void SetStatus(string s) { if (_status != null) _status.text = s; }

        void SetResources(long biomass, long spores, int power)
        {
            _resources.text = "바이오매스 " + biomass.ToString("N0") + "\n포자 " + spores.ToString("N0") + "\n전투력 " + power;
        }

        void CopyAccount()
        {
            if (string.IsNullOrEmpty(_userId) || string.IsNullOrEmpty(_authToken))
            {
                SetStatus("계정 연결 후 복사할 수 있어요");
                return;
            }
            GUIUtility.systemCopyBuffer = "td1:" + _userId + ":" + _authToken;
            SetStatus("계정 백업 코드 복사 완료 · 다른 사람에게 공유하지 마세요");
        }

        // Match forestBalance in src/shared/battle.ts, including fractional compost load.
        int Stability()
        {
            int fruit = 0, appetite = 0, hunters = 0;
            foreach (var unit in _board.units)
            {
                if (unit.role == Roles.Producer) fruit += unit.level;
                else if (unit.role == Roles.Guardian) appetite += unit.level;
                else if (unit.role == Roles.Predator) hunters += unit.level;
            }
            int grazed = Math.Min(fruit, appetite);
            int capacity = _care.level >= 8 ? 7 : _care.level >= 4 ? 6 : 5;
            double load = fruit >= 2 ? Math.Min(fruit / 2.0, grazed + hunters) : 0;
            double Fit(int a, int b) => a == 0 || b == 0 ? 0 : (double)Math.Min(a, b) / Math.Max(a, b);
            double soilFit = load > 0 ? Math.Min(1, capacity / load) : 0;
            return (int)Math.Floor(100 * Math.Min(soilFit, Math.Min(Fit(fruit, appetite), Fit(grazed / 2, hunters))));
        }

        TerrariumUnit FeedTarget() => _board.units.Find(u => u.id == _selectedId)
            ?? _board.units.Find(u => !string.IsNullOrEmpty(u.id));

        void RefreshEcosystem()
        {
            const int scale = 60;
            _soilLabel.text = _soil == null ? "생태계 · 동기화 필요"
                : $"분해자 Lv.{_care.level} · 양분 {_soil.nutrients / scale}/120";
            _balanceLabel.text = _soil == null ? "" :
                $"낙엽 {_soil.leaves / scale} · 유기물 {_soil.organic / scale} · 안정도 {Stability()}%";
            var daily = _progress?.daily;
            _dailyLabel.text = daily == null ? "오늘의 미션 · 동기화 필요"
                : $"오늘 침공 {daily.raids} · 승리 {daily.wins} · 수령 {daily.claims}";
            var unit = FeedTarget();
            _targetLabel.text = unit == null ? "먹이 대상 없음"
                : $"먹이 대상 {Ui.RoleShort(unit.role)} Lv.{unit.level} ({unit.x + 1}, {unit.y + 1}) · 양분 2";
        }

        Task SyncBoard() => Guard("동기화", () => SyncNow(Meal.None));
        Task Feed(Meal meal) => Guard("먹이 주기", () => SyncNow(meal));

        async Task SyncNow(Meal meal)
        {
            var problems = BattleEngine.ValidateBoard(_board);
            if (problems.Count > 0) { SetStatus("배치 오류: " + problems[0]); return; }
            int revision = _boardRevision;
            if (meal != Meal.None && _soil == null) { SetStatus("먼저 동기화해 주세요"); return; }
            SyncResponse r;
            if (meal == Meal.Decomposer)
                r = await _api.SyncWithDecomposerFeed(_board, _care.revision);
            else if (meal == Meal.Unit)
            {
                var unit = FeedTarget();
                if (unit == null) { SetStatus("먹이를 줄 생물이 없어요"); return; }
                r = await _api.SyncWithUnitFeed(_board, unit.role, unit.id, _care.revision);
            }
            else r = await _api.Sync(_userId, _board);
            _soil = r.soil;
            _care = r.care ?? new CareState { level = 1 };
            _progress = r.progress;
            _raidReadyAt = Time.realtimeSinceStartup + r.raidCooldownSeconds;
            _biomass = r.totals.biomass;
            _spores = r.totals.spores;
            // The next debounced sync will reconcile edits made while this request was in flight.
            if (revision == _boardRevision && r.board != null && BattleEngine.ValidateBoard(r.board).Count == 0)
            {
                _board = r.board;
                SaveBoard();
                _myGrid.ShowBoard(_board);
            }
            SetResources(_biomass, _spores, revision == _boardRevision ? r.powerRating : BattleEngine.ComputePowerRating(_board));
            RefreshEcosystem();
            if (meal != Meal.None && _sfx != null) _sfx.Play("upgrade");
            var y = r.offlineYield;
            string prefix = meal == Meal.None ? "" : "먹이 주기 완료 · ";
            SetStatus(prefix + (y.elapsedSeconds > 60
                ? "방치 정산: " + (y.elapsedSeconds / 60) + "분 동안 바이오매스 +" + y.biomassEarned + ", 포자 +" + y.sporesEarned +
                  (y.biomassUpkeep > 0 ? " (포식자 유지비 " + y.biomassUpkeep + ")" : "")
                : "동기화 완료 · " + _userId));
        }

        Task Raid() => Guard("침공", async () =>
        {
            if (_raidReadyAt > Time.realtimeSinceStartup) { SetStatus("침공 쿨다운 중이에요"); return; }
            var r = await _api.Raid(_userId);
            _raidReadyAt = Time.realtimeSinceStartup + r.raidCooldownSeconds;
            _progress = r.progress;
            RefreshEcosystem();
            SetStatus((r.outcome.winnerSide == Sides.Attacker ? "침공 성공" : "침공 실패") + " · 상대 전투력 " + r.defenderPower);
            await LoadInbox();
            var replay = _inbox.unclaimedBattles.Find(b => b.battleId == r.battleId);
            if (replay != null) PlayReplay(replay, true);
        });

        Task RefreshInbox() => Guard("우편함", LoadInbox);

        async Task LoadInbox()
        {
            _inbox = await _api.Inbox(_userId);
            _progress = _inbox.progress;
            RefreshEcosystem();
            RenderInbox();
        }

        void SelectTab(bool rewards)
        {
            _showRewards = rewards;
            RenderInbox();
        }

        void RenderInbox()
        {
            var content = _inboxScroll.content;
            foreach (Transform child in content)
            {
                child.gameObject.SetActive(false);
                Destroy(child.gameObject);
            }
            _inboxScroll.StopMovement();
            content.anchoredPosition = Vector2.zero;
            int rewards = _inbox?.unclaimedBattles.Count ?? 0;
            int defenses = _inbox?.defenseReports.Count ?? 0;
            _rewardsTab.GetComponentInChildren<Text>().text = "보상 (" + rewards + ")";
            _defenseTab.GetComponentInChildren<Text>().text = "방어 (" + defenses + ")";
            var active = new Color(0.26f, 0.55f, 0.34f, 1f);
            _rewardsTab.image.color = _showRewards ? active : Ui.ButtonBg;
            _defenseTab.image.color = _showRewards ? Ui.ButtonBg : active;
            _claimAll.gameObject.SetActive(_showRewards && rewards > 0);
            if (_inbox == null) return;

            bool mine = _showRewards;
            foreach (var b in mine ? _inbox.unclaimedBattles : _inbox.defenseReports)
            {
                var row = Ui.Panel(content, "Row", 0, 0, 364, 26, new Color(1, 1, 1, 0.05f));
                row.gameObject.AddComponent<LayoutElement>().preferredHeight = 26;
                string text = mine
                    ? (b.winnerSide == Sides.Attacker ? "승리" : "패배") + " vs " + b.defenderId + " · +" + b.reward.biomass + "/" + b.reward.spores
                    : "방어 " + (b.winnerSide == Sides.Defender ? "성공" : "실패") + " vs " + b.attackerId;
                Ui.Label(row.transform, text, 6, 0, 220, 26, 11).horizontalOverflow = HorizontalWrapMode.Wrap;
                Ui.MakeButton(row.transform, "보기", 236, 2, 56, 22, () => PlayReplay(b, mine));
                if (mine) Ui.MakeButton(row.transform, "받기", 298, 2, 60, 22, () => Run(() => Claim(b)));
            }
        }

        void PlayReplay(BattleReplay b, bool mine)
        {
            string title = mine ? "나 → " + b.defenderId : b.attackerId + " → 나";
            _replay.Play(title, b.attackerBoard, b.defenderBoard, b.rngSeed, b.winnerSide, mine);
        }

        async Task ClaimReward(BattleReplay b)
        {
            var r = await _api.Claim(_userId, b.battleId);
            _progress = r.progress;
            RefreshEcosystem();
            _biomass = r.totals.biomass;
            _spores = r.totals.spores;
            SetResources(_biomass, _spores, BattleEngine.ComputePowerRating(_board));
            SetStatus("보상 수령: 바이오매스 +" + r.biomass + ", 포자 +" + r.spores);
        }

        Task Claim(BattleReplay b) => Guard("보상 수령", async () =>
        {
            await ClaimReward(b);
            if (_sfx != null) _sfx.Play("claim");
            await LoadInbox();
        });

        Task ClaimAll() => Guard("모두 받기", async () =>
        {
            var rewards = _inbox.unclaimedBattles;
            int claimed = 0, skipped = 0;
            try
            {
                foreach (var battle in rewards)
                {
                    try { await ClaimReward(battle); }
                    catch (ApiException e) when (e.Status == 409 && e.Code == "ALREADY_CLAIMED_OR_NOT_FOUND")
                    {
                        skipped++;
                        continue;
                    }
                    claimed++;
                }
                SetStatus("보상 " + claimed + "건 수령 완료");
            }
            finally
            {
                // Both claimed and stale rows are resolved, even when the refresh fails.
                if (claimed > 0 && _sfx != null) _sfx.Play("claim");
                rewards.RemoveRange(0, claimed + skipped);
                try { await LoadInbox(); }
                catch (ApiException e)
                {
                    RenderInbox();
                    // Preserve the original claim error unless refresh requires re-authentication.
                    if (e.Status == 401 || rewards.Count == 0) throw;
                    Debug.LogWarning("Inbox refresh failed: " + e.Code);
                }
            }
        });
    }
}
