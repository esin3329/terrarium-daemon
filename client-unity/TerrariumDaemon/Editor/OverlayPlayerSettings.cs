using UnityEditor;
using UnityEngine;
using UnityEngine.Rendering;

namespace TerrariumDaemon.EditorTools
{
    /// <summary>One click to set the Windows player up as a transparent desktop overlay.</summary>
    public static class OverlayPlayerSettings
    {
        [MenuItem("Terrarium Daemon/Apply Overlay Player Settings")]
        public static void Apply()
        {
            PlayerSettings.productName = "Terrarium Daemon";
            PlayerSettings.fullScreenMode = FullScreenMode.Windowed;
            PlayerSettings.defaultScreenWidth = 1920;
            PlayerSettings.defaultScreenHeight = 162;
            PlayerSettings.resizableWindow = false;
            PlayerSettings.allowFullscreenSwitch = false;
            PlayerSettings.runInBackground = true;
            PlayerSettings.visibleInBackground = true;
            // Per-pixel transparency through DWM needs the legacy (non flip-model) D3D11 swap chain.
            PlayerSettings.useFlipModelSwapchain = false;
            PlayerSettings.SetUseDefaultGraphicsAPIs(BuildTarget.StandaloneWindows64, false);
            PlayerSettings.SetGraphicsAPIs(BuildTarget.StandaloneWindows64, new[] { GraphicsDeviceType.Direct3D11 });
            Debug.Log("[Terrarium Daemon] Overlay player settings applied. Build with File > Build Profiles > Windows.");
        }
    }
}
