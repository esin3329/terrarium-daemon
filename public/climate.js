// Cosmetic only. No location, network or simulation clock is required.
export function forestClimate(now, levels, light = 'auto', sky = 'auto') {
  const hour = now.getHours();
  const period = hour < 6 || hour >= 20 ? 'night' : hour >= 17 ? 'dusk' : 'day';
  const forecast = ['clear', 'rain', 'mist', 'clear', 'mist', 'rain'];
  const slot = Math.floor(now.getTime() / 900000);
  return {
    light: light === 'auto' ? period : light,
    sky: sky === 'auto' ? forecast[slot % forecast.length] : sky,
    growth: levels >= 20 ? 'ancient' : levels >= 12 ? 'bloom' : 'young',
  };
}
