import { CITIES } from "./geo";

export interface Weather { temperature: number; raining: boolean }
const cache = new Map<string, { at: number; value: Weather | null }>();

/** Open-Meteo: free and keyless. Only the city centre is sent, never the user's own location. Failure just means no tip. */
export async function weatherIn(city: string): Promise<Weather | null> {
  const hit = cache.get(city);
  if (hit && Date.now() - hit.at < (hit.value ? 30 : 1) * 60_000) return hit.value; // retry failures after a minute
  let value: Weather | null = null;
  try {
    const { lat, lng } = CITIES[city];
    const res = await fetch(`https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lng}&current=temperature_2m,precipitation`, { signal: AbortSignal.timeout(6000) });
    const { current } = await res.json();
    if (typeof current?.temperature_2m === "number") value = { temperature: Math.round(current.temperature_2m), raining: current.precipitation > 0 };
  } catch (e) {
    console.warn("weather unavailable:", (e as Error).message);
  }
  cache.set(city, { at: Date.now(), value });
  return value;
}

/** For Genie's prompt: whatever is already known, so a slow weather service never delays a reply. */
export const knownWeather = (city: string): Weather | null => cache.get(city)?.value ?? null;
