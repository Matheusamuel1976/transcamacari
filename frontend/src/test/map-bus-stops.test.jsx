import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, test, vi } from 'vitest';
import { ChapterMapa } from '../components/chapters/ChapterMapa';

const linesApi = vi.hoisted(() => ({ loadPublicLines: vi.fn(), searchText: value => String(value ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase() }));
const mapState = vi.hoisted(() => ({ setView: vi.fn(), remove: vi.fn(), invalidateSize: vi.fn(), stopClicks: [] }));
vi.mock('../services/lines', () => linesApi);
vi.mock('../hooks/useReducedMotion', () => ({ useReducedMotion: () => false }));
vi.mock('leaflet', () => {
  const layer = () => ({
    addTo() { return this; }, bindTooltip() { return this; }, on() { return this; }, off() { return this; },
    remove() { return this; }, clearLayers() {}, getBounds() { return { isValid: () => false }; },
  });
  return {
    default: {
      map: () => ({ ...mapState, on() {}, remove: mapState.remove, invalidateSize: mapState.invalidateSize }),
      featureGroup: layer,
      tileLayer: layer,
      circleMarker: () => {
        const item = layer();
        item.on = (event, callback) => {
          if (event === 'click') mapState.stopClicks.push(callback);
          return item;
        };
        return item;
      },
      marker: layer,
      divIcon: () => ({}),
      polyline: layer,
      latLngBounds: () => ({ isValid: () => false }),
      control: { zoom: layer, scale: layer },
    },
  };
});

const local = (id, name, lat, lng, ordem, sentido = 'ida') => ({
  id, nome: name, latitude: lat, longitude: lng, ordem, sentido, geocoding_source: 'manual',
});
const route = (sentido, coordinates) => ({ sentido, geometry: { type: 'LineString', coordinates } });
const fixtureLines = [
  {
    id: 1, code: 'S01', name: 'Centro', locais: [
      local(1, 'Parada Central', -12.7, -38.3, 0), local(2, 'Mercado', -12.7, -38.31, 1),
    ],
    points: [[-12.7, -38.3], [-12.7, -38.31]],
    routePoints: [[-12.7, -38.3], [-12.699, -38.305], [-12.7, -38.31]],
    routes: [route('ida', [[-38.3, -12.7], [-38.305, -12.699], [-38.31, -12.7]])],
  },
  {
    id: 2, code: 'S02', name: 'Orla', locais: [
      local(3, 'Parada Central', -12.7, -38.3, 0), local(4, 'Praça', -12.7, -38.32, 1),
    ],
    points: [[-12.7, -38.3], [-12.7, -38.32]],
    routePoints: [[-12.7, -38.3], [-12.699, -38.31], [-12.7, -38.32]],
    routes: [route('ida', [[-38.3, -12.7], [-38.31, -12.699], [-38.32, -12.7]])],
  },
];

async function mountMap() {
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  await act(async () => root.render(<ChapterMapa />));
  return { container, root };
}

test('pede localização ao abrir o mapa; se negada, mantém os pontos e lista as linhas do local selecionado', async () => {
  mapState.stopClicks = [];
  const geolocation = { getCurrentPosition: vi.fn((_success, denied) => denied({ code: 1 })) };
  Object.defineProperty(navigator, 'geolocation', { configurable: true, value: geolocation });
  linesApi.loadPublicLines.mockResolvedValue(fixtureLines);
  const { container, root } = await mountMap();

  expect(geolocation.getCurrentPosition).toHaveBeenCalledOnce();
  expect(container.textContent).toContain('Localização não autorizada');
  expect(container.textContent).toContain('Mercado');
  expect(container.textContent).toContain('Praça');
  expect(mapState.stopClicks.length).toBeGreaterThan(0);
  await act(async () => mapState.stopClicks[0]());
  expect(container.textContent).toContain('S01');
  expect(container.textContent).toContain('S02');

  const line = Array.from(container.querySelectorAll('button')).find(button => button.textContent.includes('S01') && button.textContent.includes('Centro'));
  await act(async () => line.click());
  expect(container.textContent).toContain('Mercado');
  expect(container.textContent).toContain('Sem rastreamento ou previsão de chegada disponível');
  expect(container.textContent).not.toContain('min 42 s');
  await act(async () => root.unmount());
  container.remove();
});

test('com localização, mostra somente pontos dentro do raio de 1,5 km', async () => {
  Object.defineProperty(navigator, 'geolocation', {
    configurable: true,
    value: { getCurrentPosition: vi.fn(success => success({ coords: { latitude: -12.7, longitude: -38.3 } })) },
  });
  linesApi.loadPublicLines.mockResolvedValue(fixtureLines);
  const { container, root } = await mountMap();

  expect(container.textContent).toContain('Parada Central');
  expect(container.textContent).not.toContain('Praça');
  await act(async () => root.unmount());
  container.remove();
});

test('o atalho existente de uma linha abre o percurso pelo ponto próximo daquela linha', async () => {
  Object.defineProperty(navigator, 'geolocation', {
    configurable: true,
    value: { getCurrentPosition: vi.fn((_success, denied) => denied({ code: 1 })) },
  });
  linesApi.loadPublicLines.mockResolvedValue(fixtureLines);
  const { container, root } = await mountMap();

  await act(async () => window.dispatchEvent(new CustomEvent('transcamacari:line', { detail: { id: 1 } })));

  expect(container.textContent).toContain('S01 · Centro');
  expect(container.textContent).toContain('Mercado');
  expect(container.textContent).toContain('Sem rastreamento ou previsão de chegada disponível');
  await act(async () => root.unmount());
  container.remove();
});
