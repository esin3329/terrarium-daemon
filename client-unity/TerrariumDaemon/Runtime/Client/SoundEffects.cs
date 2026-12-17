using System.Collections.Generic;
using UnityEngine;

namespace TerrariumDaemon.Client
{
    [DefaultExecutionOrder(-10)] // Load mute state before TerrariumApp builds the UI.
    public class SoundEffects : MonoBehaviour
    {
        const string PrefMuted = "td.muted";
        readonly Dictionary<string, AudioClip> _clips = new Dictionary<string, AudioClip>();
        readonly Dictionary<string, float> _lastPlayed = new Dictionary<string, float>();
        AudioSource _source;

        public bool Muted { get; private set; }

        void Awake()
        {
            Muted = PlayerPrefs.GetInt(PrefMuted, 0) == 1;
            if (FindAnyObjectByType<AudioListener>() == null) gameObject.AddComponent<AudioListener>();
            _source = GetComponent<AudioSource>();
            if (_source == null) _source = gameObject.AddComponent<AudioSource>();
            _source.playOnAwake = false;
            _source.spatialBlend = 0f;
            _source.volume = 0.55f;
            _source.mute = Muted;
        }

        public void SetMuted(bool muted)
        {
            Muted = muted;
            if (_source != null) _source.mute = muted;
            PlayerPrefs.SetInt(PrefMuted, muted ? 1 : 0);
            PlayerPrefs.Save();
        }

        public bool ToggleMuted()
        {
            SetMuted(!Muted);
            return Muted;
        }

        public void Play(string name, float volumeScale = 1f)
        {
            if (Muted || string.IsNullOrEmpty(name) || _source == null) return;
            float now = Time.unscaledTime;
            float cooldown = name == "attack" || name == "reflect" ? 0.06f : 0.03f;
            if (_lastPlayed.TryGetValue(name, out float last) && now - last < cooldown) return;
            if (!_clips.TryGetValue(name, out var clip))
                _clips[name] = clip = Resources.Load<AudioClip>("TerrariumDaemon/Sfx/" + name);
            if (clip == null) return;
            _lastPlayed[name] = now;
            _source.PlayOneShot(clip, Mathf.Clamp01(volumeScale));
        }
    }
}
