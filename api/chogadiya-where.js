// The visitor's approximate place, for the Chogadiya clock when the device's own location is not available.
// GET /api/chogadiya/where -> {city, lat, lon} from the location headers Vercel adds to each request.
// Nothing is stored or logged, and no outside service is asked.
export default function handler(request, response) {
  const h = (name) => request.headers[`x-vercel-ip-${name}`];
  const num = (v) => (v === undefined || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));
  let city = h('city') || '';
  try { city = decodeURIComponent(city); } catch { /* keep it as sent */ }
  response.setHeader('Cache-Control', 'private, no-store');
  return response.status(200).json({ city: city.slice(0, 80), lat: num(h('latitude')), lon: num(h('longitude')) });
}
