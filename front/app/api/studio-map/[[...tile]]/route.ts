// Same-origin delivery keeps the map usable on networks where the browser
// cannot reach the tile CDN. Only this fixed public provider is accessible.
const PROVIDER = 'https://tiles.openfreemap.org';
type Manifest = { tiles: string[]; minzoom?: number; maxzoom?: number; attribution?: string };

async function manifest(): Promise<Manifest> {
  const response = await fetch(`${PROVIDER}/planet`, { next: { revalidate: 3600 }, signal: AbortSignal.timeout(10000) });
  if (!response.ok) throw new Error('Tile manifest unavailable');
  const value = await response.json() as Manifest;
  if (!value.tiles?.[0]?.startsWith(`${PROVIDER}/planet/`)) throw new Error('Unexpected tile source');
  return value;
}

export async function GET(request: Request, { params }: { params: Promise<{ tile?: string[] }> }) {
  const { tile } = await params;
  if (tile && (tile.length !== 3 || tile.some(n => !/^\d{1,5}$/.test(n)))) return new Response('Invalid tile', { status: 400 });
  if (tile) {
    const [z,x,y] = tile.map(Number);
    if (z > 14 || x >= 2**z || y >= 2**z) return new Response('Invalid tile', { status: 400 });
  }
  try {
    const source = await manifest();
    if (!tile) {
      return Response.json({ tilejson: '3.0.0', minzoom: source.minzoom ?? 0, maxzoom: Math.min(source.maxzoom ?? 14,14),
        tiles: [new URL('/api/studio-map/{z}/{x}/{y}', request.url).href.replaceAll('%7B','{').replaceAll('%7D','}')],
      }, { headers: { 'Cache-Control': 'public, max-age=3600' } });
    }
    const [z,x,y] = tile;
    const url = source.tiles[0].replace('{z}',z).replace('{x}',x).replace('{y}',y);
    const response = await fetch(url, { next: { revalidate: 86400 }, signal: AbortSignal.timeout(12000) });
    if (!response.ok) return new Response('Map tile unavailable', { status: 502 });
    return new Response(await response.arrayBuffer(), { headers: { 'Content-Type': 'application/x-protobuf', 'Cache-Control': 'public, max-age=86400, stale-while-revalidate=604800' } });
  } catch {
    return new Response('Map temporarily unavailable', { status: 503, headers: { 'Cache-Control': 'no-store' } });
  }
}
