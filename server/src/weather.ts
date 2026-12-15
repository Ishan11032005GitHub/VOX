// Current weather and a 3-day outlook from Open-Meteo (free, no API key).
const CODES: Record<number, string> = {
  0: "clear sky", 1: "mainly clear", 2: "partly cloudy", 3: "overcast", 45: "fog", 48: "freezing fog",
  51: "light drizzle", 53: "drizzle", 55: "heavy drizzle", 56: "freezing drizzle", 57: "freezing drizzle",
  61: "light rain", 63: "rain", 65: "heavy rain", 66: "freezing rain", 67: "freezing rain",
  71: "light snow", 73: "snow", 75: "heavy snow", 77: "snow grains", 80: "light showers", 81: "showers", 82: "violent showers",
  85: "snow showers", 86: "heavy snow showers", 95: "thunderstorm", 96: "thunderstorm with hail", 99: "severe thunderstorm with hail"
};
export const describeWeatherCode = (code: unknown) => CODES[Number(code)] ?? "unknown conditions";

const cache = new Map<string, { at: number; result: unknown }>();

export function cleanPlace(value: unknown): string {
  return typeof value === "string" ? value.replace(/[^\p{L}\p{M}\p{N}\s,.'-]/gu, " ").replace(/\s+/g, " ").trim().slice(0, 80) : "";
}

export async function fetchWeather(placeInput: unknown) {
  const place = cleanPlace(placeInput);
  if (!place) throw new Error("A place name is required.");
  const key = place.toLowerCase();
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < 10 * 60 * 1000) return hit.result;
  const name = place.split(",")[0].trim();
  const geo = await fetch(`https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(name)}&count=1&language=en&format=json`, { signal: AbortSignal.timeout(8_000) });
  const geoData: any = await geo.json();
  const loc = geoData?.results?.[0];
  if (!loc) return { error: `I couldn't find a place called ${place}.` };
  const forecast = await fetch(`https://api.open-meteo.com/v1/forecast?latitude=${loc.latitude}&longitude=${loc.longitude}&current=temperature_2m,apparent_temperature,relative_humidity_2m,weather_code,wind_speed_10m&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max&timezone=auto&forecast_days=3`, { signal: AbortSignal.timeout(8_000) });
  const data: any = await forecast.json();
  if (!data?.current) throw new Error("Weather service returned no data.");
  const result = {
    place: [loc.name, loc.admin1, loc.country].filter(Boolean).join(", "),
    now: {
      conditions: describeWeatherCode(data.current.weather_code),
      temperatureC: Math.round(data.current.temperature_2m), feelsLikeC: Math.round(data.current.apparent_temperature),
      humidityPercent: data.current.relative_humidity_2m, windKmh: Math.round(data.current.wind_speed_10m)
    },
    nextDays: (data.daily?.time ?? []).map((date: string, i: number) => ({
      date, conditions: describeWeatherCode(data.daily.weather_code[i]),
      highC: Math.round(data.daily.temperature_2m_max[i]), lowC: Math.round(data.daily.temperature_2m_min[i]),
      rainChancePercent: data.daily.precipitation_probability_max?.[i] ?? null
    }))
  };
  cache.set(key, { at: Date.now(), result });
  if (cache.size > 200) cache.delete(cache.keys().next().value!);
  return result;
}
