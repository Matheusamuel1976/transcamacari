import { expect, test } from 'vitest';
import { buildBusStops, buildLineJourney, getNearbyBusStops } from '../services/busStops';

const makeLine = (id, code, name, places) => ({
  id,
  code,
  name,
  locais: places.map((place, index) => ({
    id: `${id}-${index}`,
    nome: place.nome,
    latitude: place.latitude,
    longitude: place.longitude,
    sentido: 'ida',
    ordem: index,
    geocoding_source: place.geocoding_source ?? 'manual',
  })),
});

test('agrupa apenas paradas com coordenadas iguais e nome normalizado igual', () => {
  const stops = buildBusStops([
    makeLine(1, 'S01', 'Centro', [{ nome: 'Praça   Central', latitude: '-12.7', longitude: '-38.3' }]),
    makeLine(2, 'S02', 'Orla', [{ nome: 'Praca Central', latitude: -12.7, longitude: -38.3 }]),
    makeLine(3, 'S03', 'Mercado', [{ nome: 'Praça Central', latitude: -12.70001, longitude: -38.3 }]),
    makeLine(4, 'S04', 'Terminal', [{ nome: 'Terminal Central', latitude: -12.7, longitude: -38.3 }]),
  ]);

  expect(stops).toHaveLength(3);
  expect(stops.find(stop => stop.lines.length === 2)?.lines.map(line => line.code)).toEqual(['S01', 'S02']);
});

test('ignora coordenadas inválidas e estimadas ao criar pontos do mapa', () => {
  const stops = buildBusStops([makeLine(1, 'S01', 'Centro', [
    { nome: 'Válida', latitude: -12.7, longitude: -38.3 },
    { nome: 'Estimativa', latitude: -12.71, longitude: -38.31, geocoding_source: 'estimated' },
    { nome: 'Inválida', latitude: null, longitude: -38.32 },
  ])]);

  expect(stops.map(stop => stop.name)).toEqual(['Válida']);
});

test('associa pontos oficiais à geometria pública mais próxima e preserva os não associados', () => {
  const line = makeLine(1, 'S01', 'Centro', [
    { nome: 'Origem', latitude: -12.7, longitude: -38.3 },
    { nome: 'Destino', latitude: -12.7, longitude: -38.31 },
  ]);
  line.routes = [{ sentido: 'ida', geometry: { type: 'LineString', coordinates: [[-38.3, -12.7], [-38.31, -12.7]] } }];
  const stops = buildBusStops([line], [
    { id: 'kml-1', code: 'BDT_1', rua: 'Rua da rota', latitude: -12.7, longitude: -38.305 },
    { id: 'kml-2', code: 'BDT_2', rua: 'Sem rota', latitude: -12.72, longitude: -38.35 },
  ]);
  expect(stops.find(stop => stop.name === 'Rua da rota').lines.map(item => item.code)).toEqual(['S01']);
  expect(stops.find(stop => stop.name === 'Sem rota').lines).toEqual([]);
});

test('filtra pontos pelo raio de 1,5 km e mostra todos quando não há posição', () => {
  const stops = buildBusStops([makeLine(1, 'S01', 'Centro', [
    { nome: 'Próxima', latitude: -12.7, longitude: -38.3 },
    { nome: 'Distante', latitude: -12.72, longitude: -38.3 },
  ])]);

  expect(getNearbyBusStops(stops, { latitude: -12.7, longitude: -38.3 }).map(stop => stop.name)).toEqual(['Próxima']);
  expect(getNearbyBusStops(stops, null).map(stop => stop.name)).toEqual(['Próxima', 'Distante']);
});

test('combina ida e volta conectadas numa geometria contínua e ordena as paradas', () => {
  const line = makeLine(1, 'S01', 'Centro', [
    { nome: 'Origem', latitude: -12.7, longitude: -38.3 },
    { nome: 'Destino', latitude: -12.7, longitude: -38.31 },
  ]);
  line.locais.push({ id: '1-2', nome: 'Destino', latitude: -12.7, longitude: -38.31, sentido: 'volta', ordem: 0, geocoding_source: 'manual' });
  line.locais.push({ id: '1-3', nome: 'Origem', latitude: -12.7, longitude: -38.3, sentido: 'volta', ordem: 1, geocoding_source: 'manual' });
  line.routes = [
    { sentido: 'ida', geometry: { type: 'LineString', coordinates: [[-38.3, -12.7], [-38.305, -12.699], [-38.31, -12.7]] } },
    { sentido: 'volta', geometry: { type: 'LineString', coordinates: [[-38.31, -12.7], [-38.305, -12.701], [-38.3, -12.7]] } },
  ];

  const journey = buildLineJourney(line);

  expect(journey.path).toHaveLength(5);
  expect(journey.path[0]).toEqual([-12.7, -38.3]);
  expect(journey.path.at(-1)).toEqual([-12.7, -38.3]);
  expect(journey.stops.map(stop => stop.nome)).toEqual(['Origem', 'Destino', 'Destino', 'Origem']);
});

test('usa a ida em sentido inverso quando não há volta conectada e rejeita geometria sem pontos próximos', () => {
  const line = makeLine(1, 'S01', 'Centro', [
    { nome: 'Origem', latitude: -12.7, longitude: -38.3 },
    { nome: 'Destino', latitude: -12.7, longitude: -38.31 },
  ]);
  line.locais.push({ id: '1-2', nome: 'Destino', latitude: -12.7, longitude: -38.31, sentido: 'volta', ordem: 0, geocoding_source: 'manual' });
  line.locais.push({ id: '1-3', nome: 'Origem', latitude: -12.7, longitude: -38.3, sentido: 'volta', ordem: 1, geocoding_source: 'manual' });
  line.routes = [
    { sentido: 'ida', geometry: { type: 'LineString', coordinates: [[-38.3, -12.7], [-38.305, -12.699], [-38.31, -12.7]] } },
    { sentido: 'volta', geometry: { type: 'LineString', coordinates: [[-38.31001, -12.7], [-38.305, -12.701], [-38.3, -12.7]] } },
  ];

  const journey = buildLineJourney(line);
  expect(journey.path).toHaveLength(5);
  expect(journey.path[2]).toEqual([-12.7, -38.31]);
  expect(journey.path.at(-1)).toEqual([-12.7, -38.3]);

  line.routes[0].geometry.coordinates = [[-38.1, -12.5], [-38.11, -12.5]];
  expect(buildLineJourney(line)).toBeNull();
});
