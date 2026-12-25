/** Visiting order by nearest next shop, on straight-line distances. No assumed depot, speed, fuel price or score. */
export interface Stop { id: string; name: string; address: string | null; latitude: number; longitude: number }
export interface Point { latitude: number; longitude: number }

export function distanceKm(a: Point, b: Point): number {
  const rad = (d: number) => (d * Math.PI) / 180;
  const h = Math.sin(rad(b.latitude - a.latitude) / 2) ** 2 + Math.cos(rad(a.latitude)) * Math.cos(rad(b.latitude)) * Math.sin(rad(b.longitude - a.longitude) / 2) ** 2;
  return 6371 * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
}

export const routeKm = (stops: Point[]) => stops.slice(1).reduce((sum, s, i) => sum + distanceKm(stops[i], s), 0);

/** Starts at the first stop given, always drives to the nearest shop not yet visited, then swaps stretches while that makes the way shorter. */
export function shortestOrder<T extends Point>(stops: T[]): T[] {
  if (stops.length < 3) return [...stops];
  const rest = stops.slice(1); const route = [stops[0]];
  while (rest.length) {
    const here = route[route.length - 1]; let best = 0;
    rest.forEach((s, i) => { if (distanceKm(here, s) < distanceKm(here, rest[best])) best = i; });
    route.push(rest.splice(best, 1)[0]);
  }
  for (let improved = true, rounds = 0; improved && rounds < 50; rounds++) {
    improved = false;
    for (let i = 1; i < route.length - 1; i++) for (let k = i + 1; k < route.length; k++) {
      // turning the stretch i..k round changes only the way into it and the way out of it
      const [a, b, c, d] = [route[i - 1], route[i], route[k], route[k + 1]];
      const gain = distanceKm(a, b) + (d ? distanceKm(c, d) : 0) - distanceKm(a, c) - (d ? distanceKm(b, d) : 0);
      if (gain > 1e-9) { route.splice(i, k - i + 1, ...route.slice(i, k + 1).reverse()); improved = true; }
    }
  }
  return routeKm(route) <= routeKm(stops) ? route : [...stops];
}
