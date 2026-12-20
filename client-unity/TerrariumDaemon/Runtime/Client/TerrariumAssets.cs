using System.Collections.Generic;
using UnityEngine;

namespace TerrariumDaemon.Client
{
    public static class TerrariumAssets
    {
        static readonly Dictionary<string, Sprite> Sprites = new Dictionary<string, Sprite>();

        public static int TierForLevel(int level) => level >= 8 ? 3 : level >= 4 ? 2 : 1;

        public static Sprite CreatureSprite(string role, int level)
        {
            if (string.IsNullOrEmpty(role)) return null;
            return LoadSpriteResource("TerrariumDaemon/Creatures/" + role.ToLowerInvariant() + "_t" + TierForLevel(level));
        }

        public static Sprite BackgroundSprite(string name)
        {
            if (string.IsNullOrEmpty(name)) return null;
            return LoadSpriteResource("TerrariumDaemon/Bg/" + name);
        }

        public static Sprite FxSprite(string name)
        {
            if (string.IsNullOrEmpty(name)) return null;
            return LoadSpriteResource("TerrariumDaemon/Fx/" + name);
        }

        internal static Sprite LoadSpriteResource(string resourcePath)
        {
            if (Sprites.TryGetValue(resourcePath, out var cached) && cached != null) return cached;

            // Projects can import the package PNGs as default textures without sprite metadata.
            var tex = Resources.Load<Texture2D>(resourcePath);
            if (tex == null) return null;
            var sprite = Sprite.Create(tex, new Rect(0, 0, tex.width, tex.height), new Vector2(0.5f, 0.5f), 100f);
            Sprites[resourcePath] = sprite;
            return sprite;
        }
    }
}
