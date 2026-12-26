using System.Text;
using System.Threading.Tasks;
using UnityEngine;
using UnityEngine.Networking;
using TerrariumDaemon.Shared;

namespace TerrariumDaemon.Net
{
    /// <summary>Thin async wrapper over the REST endpoints. Call from the main thread.</summary>
    public class TerrariumApiClient
    {
        const string GuestPath = "/api/v1/auth/guest";
        readonly string _baseUrl;
        string _authToken, _userId;
        public int TimeoutSeconds = 10;

        public TerrariumApiClient(string baseUrl) { _baseUrl = baseUrl.TrimEnd('/'); }

        public void SetAuthToken(string token, string userId = null)
        {
            _authToken = token;
            _userId = userId;
        }

        public Task<GuestAuthResponse> RegisterGuest(string preferredUserId) =>
            Send<GuestAuthResponse>("POST", GuestPath, string.IsNullOrEmpty(preferredUserId)
                ? "{}"
                : JsonUtility.ToJson(new GuestAuthRequest { userId = preferredUserId }));

        public Task<SyncResponse> Sync(string userId, TerrariumBoard board) =>
            Send<SyncResponse>("POST", "/api/v1/terrarium/sync", JsonUtility.ToJson(new SyncRequest { userId = userId, board = board }));

        public Task<SyncResponse> SyncWithDecomposerFeed(TerrariumBoard board, int revision) =>
            Send<SyncResponse>("POST", "/api/v1/terrarium/sync", JsonUtility.ToJson(new DecomposerFeedSyncRequest
            {
                userId = _userId, board = board,
                feed = new DecomposerFeedRequest { revision = revision }
            }));

        public Task<SyncResponse> SyncWithUnitFeed(TerrariumBoard board, string role, string unitId, int revision) =>
            Send<SyncResponse>("POST", "/api/v1/terrarium/sync", JsonUtility.ToJson(new UnitFeedSyncRequest
            {
                userId = _userId, board = board,
                feed = new UnitFeedRequest { role = role, unitId = unitId, revision = revision }
            }));

        public Task<AccountStateResponse> GetTerrarium() =>
            Send<AccountStateResponse>("GET", "/api/v1/terrarium", null);

        public Task<RaidResponse> Raid(string userId) =>
            Send<RaidResponse>("POST", "/api/v1/battles/raid", JsonUtility.ToJson(new UserRequest { userId = userId }));

        public Task<InboxResponse> Inbox(string userId) =>
            Send<InboxResponse>("GET", "/api/v1/inbox/" + UnityWebRequest.EscapeURL(userId), null);

        public Task<ClaimResponse> Claim(string userId, string battleId) =>
            Send<ClaimResponse>("POST", "/api/v1/inbox/claim", JsonUtility.ToJson(new ClaimRequest { userId = userId, battleId = battleId }));

        public async Task<bool> Health()
        {
            try { await Send<ErrorResponse>("GET", "/health", null); return true; }
            catch (ApiException) { return false; }
        }

        async Task<T> Send<T>(string method, string path, string jsonBody)
        {
            using (var req = new UnityWebRequest(_baseUrl + path, method))
            {
                req.downloadHandler = new DownloadHandlerBuffer();
                if (jsonBody != null)
                {
                    req.uploadHandler = new UploadHandlerRaw(Encoding.UTF8.GetBytes(jsonBody));
                    req.SetRequestHeader("Content-Type", "application/json");
                }
                if (!string.IsNullOrEmpty(_authToken) && path.StartsWith("/api/v1/", System.StringComparison.Ordinal) && path != GuestPath)
                    req.SetRequestHeader("Authorization", "Bearer " + _authToken);
                req.timeout = TimeoutSeconds;

                var tcs = new TaskCompletionSource<bool>();
                req.SendWebRequest().completed += _ => tcs.TrySetResult(true);
                await tcs.Task;

                string text = req.downloadHandler != null ? req.downloadHandler.text : null;
                if (req.result == UnityWebRequest.Result.ConnectionError || req.result == UnityWebRequest.Result.DataProcessingError)
                    throw new ApiException(0, "NETWORK_ERROR: " + req.error);
                if (req.responseCode < 200 || req.responseCode >= 300)
                {
                    ErrorResponse err = null;
                    if (!string.IsNullOrEmpty(text))
                    {
                        try { err = JsonUtility.FromJson<ErrorResponse>(text); }
                        catch (System.ArgumentException) { }
                    }
                    string code = string.IsNullOrEmpty(err?.error) ? "HTTP_ERROR" : err.error;
                    throw new ApiException(req.responseCode, code, err?.retryAfterSeconds ?? 0);
                }
                return JsonUtility.FromJson<T>(text);
            }
        }
    }
}
