using System;
using System.Collections.Generic;
using System.IO;
using System.Text.Json;
using TerrariumDaemon.Shared;

[Serializable] class BattleCase { public TerrariumBoard attacker; public TerrariumBoard defender; public int seed; public AsyncBattleOutcome expected; }
[Serializable] class YieldCase { public TerrariumBoard board; public long lastSyncedAt; public long now; public int colonyLevel; public OfflineYield expected; }
[Serializable] class PowerCase { public TerrariumBoard board; public int expected; }
[Serializable] class UnitRuleCase { public string role; public int level, hp, atk, biomass, spores; }
[Serializable] class Golden { public int engineVersion; public List<BattleCase> battles; public List<YieldCase> yields; public List<PowerCase> powers; public List<UnitRuleCase> unitRules; }

static class Program
{
    static int Main(string[] args)
    {
        var opts = new JsonSerializerOptions { IncludeFields = true };
        var g = JsonSerializer.Deserialize<Golden>(File.ReadAllText(args[0]), opts);
        int fail = 0;
        if (g.engineVersion != BattleEngine.EngineVersion) { fail++; Console.WriteLine("engine version mismatch"); }
        if (g.unitRules.Count != 30) { fail++; Console.WriteLine("expected 30 unit rules"); }
        foreach (var c in g.unitRules)
        {
            var stats = UnitRules.GetUnitStats(c.role, c.level);
            var cost = UnitRules.GetUnitTotalCost(c.role, c.level);
            if (stats.hp != c.hp || stats.atk != c.atk || cost.biomass != c.biomass || cost.spores != c.spores)
            {
                fail++;
                Console.WriteLine($"unit rule mismatch {c.role} level {c.level}");
            }
        }
        var starter = UnitRules.GetBoardCost(UnitRules.CreateStarterBoard());
        if (starter.biomass > UnitRules.StarterBudgetBiomass || starter.spores > UnitRules.StarterBudgetSpores)
        {
            fail++;
            Console.WriteLine("starter board exceeds budget");
        }
        foreach (var c in g.battles)
        {
            var before = JsonSerializer.Serialize(c.attacker, opts) + JsonSerializer.Serialize(c.defender, opts);
            var got = BattleEngine.ResolveAsyncBattle(c.attacker, c.defender, c.seed);
            if (JsonSerializer.Serialize(got, opts) != JsonSerializer.Serialize(c.expected, opts)) { fail++; if (fail < 4) Console.WriteLine("battle mismatch seed " + c.seed); }
            if (JsonSerializer.Serialize(c.attacker, opts) + JsonSerializer.Serialize(c.defender, opts) != before) { fail++; Console.WriteLine("input mutated"); }
        }
        foreach (var c in g.yields)
            if (JsonSerializer.Serialize(BattleEngine.CalculateOfflineYield(c.board, c.lastSyncedAt, c.now, c.colonyLevel), opts) != JsonSerializer.Serialize(c.expected, opts)) { fail++; Console.WriteLine("yield mismatch"); }
        foreach (var c in g.powers)
            if (BattleEngine.ComputePowerRating(c.board) != c.expected) { fail++; Console.WriteLine("power mismatch " + BattleEngine.ComputePowerRating(c.board) + " vs " + c.expected); }
        Console.WriteLine($"battles {g.battles.Count}, yields {g.yields.Count}, powers {g.powers.Count}, unit rules {g.unitRules.Count}, failures {fail}");
        return fail == 0 ? 0 : 1;
    }
}
