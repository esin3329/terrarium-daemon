using System;
using System.Collections.Generic;
using TerrariumDaemon.Shared;

namespace TerrariumDaemon.Net
{
    // DTOs mirror the Hono server's JSON (field names are camelCase on purpose).

    [Serializable] public class GuestAuthRequest { public string userId; }
    [Serializable] public class GuestAuthResponse { public bool ok; public string userId; public string token; }
    [Serializable] public class SyncRequest { public string userId; public TerrariumBoard board; }
    // JsonUtility emits empty values for null fields. Omit unused fields by construction.
    [Serializable] public class DecomposerFeedRequest { public string role = "DECOMPOSER"; public int revision; }
    [Serializable] public class UnitFeedRequest { public string role; public string unitId; public int revision; }
    [Serializable] public class DecomposerFeedSyncRequest { public string userId; public TerrariumBoard board; public DecomposerFeedRequest feed; }
    [Serializable] public class UnitFeedSyncRequest { public string userId; public TerrariumBoard board; public UnitFeedRequest feed; }
    [Serializable] public class UserRequest { public string userId; }
    [Serializable] public class ClaimRequest { public string userId; public string battleId; }

    [Serializable] public class ResourceTotals { public long biomass; public long spores; }
    // Soil is stored in sixtieths, including partial minutes of production.
    [Serializable] public class SoilState { public int leaves, organic, nutrients; }
    [Serializable] public class CareState { public int revision, level; }
    [Serializable] public class ActivityCounts { public int raids, wins, claims; }
    [Serializable] public class PlayerProgress { public ActivityCounts daily, lifetime; public int resetInSeconds; }

    [Serializable]
    public class AccountStateResponse
    {
        public bool ok;
        public string userId;
        public bool hasSnapshot;
        public TerrariumBoard board;
        public int powerRating;
        public SoilState soil;
        public CareState care;
        public ResourceTotals totals;
        public long syncedAt, syncedAtMs;
        public PlayerProgress progress;
        public int raidCooldownSeconds;
    }

    [Serializable]
    public class SyncResponse
    {
        public bool ok;
        public int powerRating;
        public TerrariumBoard board;
        public OfflineYield offlineYield;
        public ResourceTotals totals;
        public long syncedAt, syncedAtMs;
        public SoilState soil;
        public CareState care;
        public PlayerProgress progress;
        public int raidCooldownSeconds;
    }

    [Serializable]
    public class RaidResponse
    {
        public string battleId;
        public string defenderId;
        public int attackerPower;
        public int defenderPower;
        public AsyncBattleOutcome outcome;
        public int raidCooldownSeconds;
        public PlayerProgress progress;
    }

    [Serializable]
    public class BattleReplay
    {
        public string battleId;
        public string attackerId;
        public string defenderId;
        public int rngSeed;
        public string winnerSide;
        public ResourceTotals reward;
        public long createdAt;
        public TerrariumBoard attackerBoard;
        public TerrariumBoard defenderBoard;
    }

    [Serializable]
    public class InboxResponse
    {
        public PlayerProgress progress;
        public string userId;
        public List<BattleReplay> unclaimedBattles = new List<BattleReplay>();
        public List<BattleReplay> defenseReports = new List<BattleReplay>();
    }

    [Serializable]
    public class ClaimResponse
    {
        public PlayerProgress progress;
        public bool ok;
        public bool claimed;
        public long biomass;
        public long spores;
        public ResourceTotals totals;
    }

    [Serializable] public class ErrorResponse { public string error; public int retryAfterSeconds; }

    public class ApiException : Exception
    {
        public readonly long Status;
        public readonly string Code;
        public readonly int RetryAfterSeconds;

        public ApiException(long status, string code, int retryAfterSeconds = 0) : base(code + " (HTTP " + status + ")")
        {
            Status = status;
            Code = code;
            RetryAfterSeconds = retryAfterSeconds;
        }
    }
}
