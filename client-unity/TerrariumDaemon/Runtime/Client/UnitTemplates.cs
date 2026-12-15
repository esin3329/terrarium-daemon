using TerrariumDaemon.Shared;

namespace TerrariumDaemon.Client
{
    public static class UnitTemplates
    {
        public const int MaxLevel = UnitRules.MaxUnitLevel;

        public static TerrariumUnit Create(string role, int level, int x, int y) =>
            UnitRules.CreateUnit(role, level, x, y);

        public static TerrariumBoard Starter() => UnitRules.CreateStarterBoard();
    }
}
