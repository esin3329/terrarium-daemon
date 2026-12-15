using System;
using System.Collections.Generic;
using System.IO;
using System.Text.Json;
using TerrariumDaemon.Shared;

class BattleCase { public TerrariumBoard attacker; public TerrariumBoard defender; public int seed; public AsyncBattleOutcome expected; }
class YieldCase { public TerrariumBoard board; public long lastSyncedAt; public long now; public OfflineYield expected; }
class PowerCase { public TerrariumBoard board; public int expected; }
class Golden { public int engineVersion; public List<BattleCase> battles; public List<YieldCase> yields; public List<PowerCase> powers; }

static class Program
{
    static int Main(string[] args)
    {
        var opts = new JsonSerializerOptions { IncludeFields = true };
        var g = JsonSerializer.Deserialize<Golden>(File.ReadAllText(args[0]), opts);
        int fail = 0;
        foreach (var c in g.battles)
        {
            var before = JsonSerializer.Serialize(c.attacker, opts) + JsonSerializer.Serialize(c.defender, opts);
            var got = BattleEngine.ResolveAsyncBattle(c.attacker, c.defender, c.seed);
            if (JsonSerializer.Serialize(got, opts) != JsonSerializer.Serialize(c.expected, opts)) { fail++; if (fail < 4) Console.WriteLine("battle mismatch seed " + c.seed); }
            if (JsonSerializer.Serialize(c.attacker, opts) + JsonSerializer.Serialize(c.defender, opts) != before) { fail++; Console.WriteLine("input mutated"); }
        }
        foreach (var c in g.yields)
            if (JsonSerializer.Serialize(BattleEngine.CalculateOfflineYield(c.board, c.lastSyncedAt, c.now), opts) != JsonSerializer.Serialize(c.expected, opts)) { fail++; Console.WriteLine("yield mismatch"); }
        foreach (var c in g.powers)
            if (BattleEngine.ComputePowerRating(c.board) != c.expected) { fail++; Console.WriteLine("power mismatch " + BattleEngine.ComputePowerRating(c.board) + " vs " + c.expected); }
        Console.WriteLine($"battles {g.battles.Count}, yields {g.yields.Count}, powers {g.powers.Count}, failures {fail}");
        return fail == 0 ? 0 : 1;
    }
}
