using TerrariumDaemon.Shared;

namespace TerrariumDaemon.Client
{
    /// <summary>
    /// Client-side stat curves for the MVP. NOTE: the server currently trusts the hp/atk it receives
    /// (within range limits); moving these curves to the server is a follow-up for anti-cheat.
    /// </summary>
    public static class UnitTemplates
    {
        public const int MaxLevel = 10;

        public static TerrariumUnit Create(string role, int level, int x, int y)
        {
            int hp, atk;
            switch (role)
            {
                case Roles.Producer: hp = 30 + 8 * level; atk = 2 + level; break;
                case Roles.Predator: hp = 50 + 12 * level; atk = 10 + 4 * level; break;
                default: hp = 90 + 20 * level; atk = 4 + 2 * level; break; // GUARDIAN
            }
            return new TerrariumUnit { id = "u" + x + y, role = role, level = level, hp = hp, atk = atk, x = x, y = y };
        }

        public static TerrariumBoard Starter()
        {
            var b = new TerrariumBoard { biomeId = "moss-cave" };
            b.units.Add(Create(Roles.Guardian, 2, 0, 1));
            b.units.Add(Create(Roles.Guardian, 2, 0, 2));
            b.units.Add(Create(Roles.Predator, 2, 1, 1));
            b.units.Add(Create(Roles.Producer, 2, 3, 0));
            b.units.Add(Create(Roles.Producer, 2, 3, 3));
            return b;
        }
    }
}
