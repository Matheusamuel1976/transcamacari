import { leafletRoute, validPoint } from './transport';
import { searchText } from './lines';

const MAX_STOP_ROUTE_DISTANCE_METERS = 150;
const EARTH_RADIUS_METERS = 6371000;

function normalizedName(value) {
  return searchText(value).trim().replace(/\s+/g, ' ');
}

function stopPoints(line, sentido) {
  return (line.locais ?? [])
    .filter(point => point.sentido === sentido && validPoint(point) && point.geocoding_source && point.geocoding_source !== 'estimated')
    .sort((a, b) => Number(a.ordem) - Number(b.ordem));
}

function distanceMeters(a, b) {
  const lat1 = Number(a.latitude ?? a[0]) * Math.PI / 180;
  const lat2 = Number(b.latitude ?? b[0]) * Math.PI / 180;
  const dLat = lat2 - lat1;
  const dLng = (Number(b.longitude ?? b[1]) - Number(a.longitude ?? a[1])) * Math.PI / 180;
  const haversine = Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_METERS * Math.asin(Math.min(1, Math.sqrt(haversine)));
}

function distanceToSegmentMeters(point, start, end) {
  const latitude = Number(point.latitude);
  const latitudeRadians = latitude * Math.PI / 180;
  const metersPerDegreeLatitude = 111132.92;
  const metersPerDegreeLongitude = 111412.84 * Math.cos(latitudeRadians);
  const project = coordinate => [
    (Number(coordinate[1]) - Number(point.longitude)) * metersPerDegreeLongitude,
    (Number(coordinate[0]) - latitude) * metersPerDegreeLatitude,
  ];
  const [ax, ay] = project(start);
  const [bx, by] = project(end);
  const lengthSquared = (bx - ax) ** 2 + (by - ay) ** 2;
  const ratio = lengthSquared ? Math.max(0, Math.min(1, -(ax * (bx - ax) + ay * (by - ay)) / lengthSquared)) : 0;
  return Math.hypot(ax + ratio * (bx - ax), ay + ratio * (by - ay));
}

function routeCoversStops(path, points) {
  return points.every(point => path.slice(1).some((end, index) =>
    distanceToSegmentMeters(point, path[index], end) <= MAX_STOP_ROUTE_DISTANCE_METERS));
}

function routePath(line, sentido) {
  const points = stopPoints(line, sentido);
  const route = line.routes?.find(item => item.sentido === sentido);
  const path = leafletRoute(route, points);
  return path.length >= 2 && routeCoversStops(path, points) ? { path, points } : null;
}

function sameCoordinate(a, b) {
  return Number(a[0]) === Number(b[0]) && Number(a[1]) === Number(b[1]);
}

function officialLineMatches(stop, line) {
  return (line.routes ?? []).some(route => {
    const coordinates = route.geometry?.coordinates;
    if (!Array.isArray(coordinates) || coordinates.length < 2) return false;
    const path = coordinates.map(([longitude, latitude]) => [Number(latitude), Number(longitude)]);
    return path.slice(1).some((end, index) => distanceToSegmentMeters(stop, path[index], end) <= MAX_STOP_ROUTE_DISTANCE_METERS);
  });
}

export function buildBusStops(lines, officialStops = []) {
  const stops = new Map();
  (Array.isArray(lines) ? lines : []).forEach(line => {
    (line.locais ?? []).forEach(point => {
      if (!validPoint(point) || !point.geocoding_source || point.geocoding_source === 'estimated') return;
      const name = String(point.nome ?? '').trim();
      const keyName = normalizedName(name);
      if (!keyName) return;
      const latitude = Number(point.latitude);
      const longitude = Number(point.longitude);
      const key = `${keyName}|${latitude}|${longitude}`;
      let stop = stops.get(key);
      if (!stop) {
        stop = {
          id: key,
          name,
          latitude,
          longitude,
          lines: new Map(),
        };
        stops.set(key, stop);
      }
      if (!stop.lines.has(String(line.id))) {
        stop.lines.set(String(line.id), {
          id: line.id,
          code: line.code,
          name: line.name,
          line,
        });
      }
    });
  });
  const linesWithGeometry = (Array.isArray(lines) ? lines : []).filter(line => (line.routes ?? []).some(route => route.geometry?.coordinates?.length >= 2));
  if (!linesWithGeometry.length) return [...stops.values()].map(stop => ({
    ...stop,
    lines: [...stop.lines.values()].sort((a, b) => String(a.code).localeCompare(String(b.code), 'pt-BR', { numeric: true })),
  }));
  (Array.isArray(officialStops) ? officialStops : []).forEach((point, index) => {
    if (!validPoint(point)) return;
    const latitude = Number(point.latitude);
    const longitude = Number(point.longitude);
    const name = String(point.rua || point.referencia || point.code || `Ponto oficial ${index + 1}`).trim();
    const key = `official|${latitude}|${longitude}`;
    let stop = [...stops.values()].find(item => Number(item.latitude) === latitude && Number(item.longitude) === longitude);
    if (!stop) stop = stops.get(key);
    if (!stop) {
      stop = { id: key, name, latitude, longitude, lines: new Map(), official: true };
      stops.set(key, stop);
    }
    linesWithGeometry.filter(line => officialLineMatches(point, line)).forEach(line => {
      if (!stop.lines.has(String(line.id))) stop.lines.set(String(line.id), { id: line.id, code: line.code, name: line.name, line });
    });
  });
  return [...stops.values()].map(stop => ({
    ...stop,
    lines: [...stop.lines.values()].sort((a, b) => String(a.code).localeCompare(String(b.code), 'pt-BR', { numeric: true })),
  }));
}

export function getNearbyBusStops(stops, location, radiusMeters = 1500) {
  if (!location || !validPoint(location)) return stops;
  return stops.filter(stop => distanceMeters(location, stop) <= radiusMeters);
}

export function buildLineJourney(line) {
  const outbound = routePath(line, 'ida');
  if (!outbound) return null;

  const inbound = routePath(line, 'volta');
  const useInbound = inbound && sameCoordinate(outbound.path.at(-1), inbound.path[0]) && sameCoordinate(inbound.path.at(-1), outbound.path[0]);
  const returnPath = useInbound ? inbound.path.slice(1) : outbound.path.slice(0, -1).reverse();
  const returnStops = useInbound ? inbound.points : [...outbound.points].reverse();

  return {
    path: [...outbound.path, ...returnPath],
    stops: [...outbound.points, ...returnStops],
  };
}

export function sameBusStop(a, b) {
  return Boolean(a && b && normalizedName(a.nome ?? a.name) === normalizedName(b.nome ?? b.name) &&
    Number(a.latitude) === Number(b.latitude) && Number(a.longitude) === Number(b.longitude));
}

