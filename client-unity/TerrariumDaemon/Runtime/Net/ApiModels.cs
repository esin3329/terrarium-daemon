using System;
using System.Collections.Generic;
using TerrariumDaemon.Shared;

namespace TerrariumDaemon.Net
{
    // DTOs mirror the Hono server's JSON (field names are camelCase on purpose).

    [Serializable] public class SyncRequest { public string userId; public TerrariumBoard board; }
    [Serializable] public class UserRequest { public string userId; }
    [Serializable] public class ClaimRequest { public string userId; public string battleId; }

    [Serializable] public class ResourceTotals { public long biomass; public long spores; }

    [Serializable]
    public class SyncResponse
    {
        public bool ok;
        public int powerRating;
        public OfflineYield offlineYield;
        public ResourceTotals totals;
        public long syncedAt;
    }

    [Serializable]
    public class RaidResponse
    {
        public string battleId;
        public string defenderId;
        public int attackerPower;
        public int defenderPower;
        public AsyncBattleOutcome outcome;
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
        public string userId;
        public List<BattleReplay> unclaimedBattles = new List<BattleReplay>();
        public List<BattleReplay> defenseReports = new List<BattleReplay>();
    }

    [Serializable]
    public class ClaimResponse
    {
        public bool ok;
        public bool claimed;
        public long biomass;
        public long spores;
        public ResourceTotals totals;
    }

    [Serializable] public class ErrorResponse { public string error; }

    public class ApiException : Exception
    {
        public readonly long Status;
        public readonly string Code;
        public ApiException(long status, string code) : base(code + " (HTTP " + status + ")") { Status = status; Code = code; }
    }
}
