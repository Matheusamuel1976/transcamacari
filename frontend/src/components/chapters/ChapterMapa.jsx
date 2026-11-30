Warning: fs was declared with const; use let for reassignable variables.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import L from 'leaflet';
import { ArrowLeft, Crosshair, Expand, Search, X } from 'lucide-react';
import { loadPublicLines, searchText } from '../../services/lines';
import { useReducedMotion } from '../../hooks/useReducedMotion';
import { ROUTE_NOTICE } from '../../services/transport';
import { buildBusStops, buildLineJourney, getNearbyBusStops, sameBusStop } from '../../services/busStops';
import officialStops from '../../data/official-bus-stops.json';

const center = [-12.6975, -38.3242];
const DEFAULT_ZOOM = 12;
const NEARBY_RADIUS_METERS = 1500;

function stopSearchText(stop) {
  return [stop.name, ...stop.lines.flatMap(line => [line.code, line.name])].join(' ');
}

export function ChapterMapa() {
  const canvas = useRef(null);
  const mapRef = useRef(null);
  const layer = useRef(null);
  const userMarker = useRef(null);
  const locationRequested = useRef(false);
  const mounted = useRef(false);
  const [lines, setLines] = useState([]);
  const [source, setSource] = useState('loading');
  const [attempt, setAttempt] = useState(0);
  const [q, setQ] = useState('');
  const [selectedStopId, setSelectedStopId] = useState(null);
  const [selectedLineId, setSelectedLineId] = useState(null);
  const [demoRouteStopId, setDemoRouteStopId] = useState(null);
  const [location, setLocation] = useState(null);
  const [locationStatus, setLocationStatus] = useState('requesting');
  const [requestedLineId, setRequestedLineId] = useState(null);
  const [requestedLineMessage, setRequestedLineMessage] = useState('');
  const [locating, setLocating] = useState(false);
  const [tileError, setTileError] = useState(false);
  const reduced = useReducedMotion();
  const stops = useMemo(() => buildBusStops(lines, officialStops), [lines]);
  const nearbyStops = useMemo(() => getNearbyBusStops(stops, location, NEARBY_RADIUS_METERS), [stops, location]);
  const filteredStops = useMemo(() => nearbyStops.filter(stop => searchText(stopSearchText(stop)).includes(searchText(q))), [nearbyStops, q]);
  const selectedStop = nearbyStops.find(stop => stop.id === selectedStopId);
  const demoDestination = selectedStop && nearbyStops.find(stop => stop.id !== selectedStop.id);
  const demoRouteActive = demoRouteStopId === selectedStopId;
  const selectedLine = selectedStop?.lines.find(line => String(line.id) === String(selectedLineId));
  const journey = useMemo(() => selectedLine ? buildLineJourney(selectedLine.line) : null, [selectedLine]);

  useEffect(() => {
    const map = L.map(canvas.current, {
      center,
      zoom: DEFAULT_ZOOM,
      zoomControl: false,
      scrollWheelZoom: false,
    });
    mapRef.current = map;
    layer.current = L.featureGroup().addTo(map);
    const tiles = L.tileLayer(
      'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png',
      {
        maxZoom: 19,
        attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
      },
    ).addTo(map);
    tiles.on('tileerror', () => setTileError(true));
    L.control.zoom({ position: 'bottomright' }).addTo(map);
    L.control.scale({ metric: true, imperial: false, position: 'bottomleft' }).addTo(map);
    const resize = new ResizeObserver(() => map.invalidateSize({ pan: false }));
    resize.observe(canvas.current);
    return () => {
      resize.disconnect();
      tiles.off();
      userMarker.current?.remove();
      map.remove();
      mapRef.current = null;
      layer.current = null;
      userMarker.current = null;
    };
  }, []);

  const requestLocation = useCallback(() => {
    if (!navigator.geolocation) {
      setLocationStatus('unavailable');
      setLocating(false);
      return;
    }
    setLocating(true);
    setLocationStatus('requesting');
    navigator.geolocation.getCurrentPosition(
      (position) => {
        if (!mounted.current) return;
        const point = [position.coords.latitude, position.coords.longitude];
        const currentLocation = { latitude: point[0], longitude: point[1] };
        setSelectedStopId(null);
        setSelectedLineId(null);
        setLocation(currentLocation);
        setLocationStatus('available');
        setLocating(false);
        mapRef.current?.setView(point, 14, { animate: !reduced });
      },
      (geoError) => {
        if (!mounted.current) return;
        setLocating(false);
        setSelectedStopId(null);
        setSelectedLineId(null);
        setLocation(null);
        setLocationStatus(geoError.code === 1 ? 'denied' : 'error');
      },
      { enableHighAccuracy: false, timeout: 10000, maximumAge: 60000 },
    );
  }, [reduced]);

  useEffect(() => {
    mounted.current = true;
    if (!locationRequested.current) {
      locationRequested.current = true;
      requestLocation();
    }
    return () => { mounted.current = false; };
  }, [requestLocation]);

  useEffect(() => {
    let alive = true;
    setSource('loading');
    loadPublicLines()
      .then(data => {
        if (alive) {
          setLines(data);
          setSource('live');
        }
      })
      .catch(() => {
        if (alive) {
          setLines([]);
          setSource('error');
        }
      });
    return () => { alive = false; };
  }, [attempt]);

  useEffect(() => {
    const chooseLine = (event) => {
      if (event.detail?.id == null) return;
      setQ('');
      setSelectedStopId(null);
      setSelectedLineId(null);
      setRequestedLineMessage('');
      setRequestedLineId(String(event.detail.id));
    };
    window.addEventListener('transcamacari:line', chooseLine);
    return () => window.removeEventListener('transcamacari:line', chooseLine);
  }, []);

  useEffect(() => {
    if (!requestedLineId || source === 'loading' || locationStatus === 'requesting') return;
    const stop = nearbyStops.find(item => item.lines.some(line => String(line.id) === requestedLineId));
    if (!stop) {
      setRequestedLineMessage(locationStatus === 'available'
        ? 'Não há ponto desta linha dentro do raio de 1,5 km.'
        : 'Não há pontos válidos cadastrados para esta linha.');
      setRequestedLineId(null);
      return;
    }
    setSelectedStopId(stop.id);
    setSelectedLineId(requestedLineId);
    mapRef.current?.setView([stop.latitude, stop.longitude], 14, { animate: !reduced });
    setRequestedLineId(null);
  }, [requestedLineId, nearbyStops, source, locationStatus, reduced]);

  useEffect(() => {
    if (!layer.current || !mapRef.current) return;
    layer.current.clearLayers();
    filteredStops.forEach(stop => {
      const selected = stop.id === selectedStopId;
      const marker = L.circleMarker([stop.latitude, stop.longitude], {
        radius: selected ? 8 : 6,
        color: '#FFFFFF',
        weight: selected ? 3 : 2,
        fillColor: selected ? '#FF6D00' : '#1A237E',
        fillOpacity: 1,
        className: selected ? 'bus-stop-marker bus-stop-marker--selected' : 'bus-stop-marker',
      }).addTo(layer.current);
      marker.on('click', () => {
        setSelectedStopId(stop.id);
        setSelectedLineId(null);
        setDemoRouteStopId(null);
      });
    });
    if (journey) {
      L.polyline(journey.path, { color: '#1A237E', weight: 5, opacity: 0.9 }).addTo(layer.current);
    }
    const demoPath = demoRouteActive && selectedStop && demoDestination
      ? [[selectedStop.latitude, selectedStop.longitude], [demoDestination.latitude, demoDestination.longitude]]
      : null;
    if (demoPath) L.polyline(demoPath, { color: '#D97706', weight: 5, opacity: 0.9, dashArray: '8 8' }).addTo(layer.current);
    const bounds = journey ? L.latLngBounds(journey.path) : demoPath ? L.latLngBounds(demoPath) : layer.current.getBounds();
    if (bounds?.isValid() && (journey || demoPath || !location)) {
      mapRef.current.fitBounds(bounds, {
        padding: [40, 40],
        maxZoom: 15,
        animate: !reduced,
      });
    }
  }, [filteredStops, selectedStopId, selectedLineId, journey, selectedStop, demoDestination, demoRouteActive, location, reduced]);

  useEffect(() => {
    if (!mapRef.current || !location) return;
    userMarker.current?.remove();
    userMarker.current = L.marker([location.latitude, location.longitude], {
      keyboard: false,
      icon: L.divIcon({
        className: 'user-location-marker',
        html: '<span aria-hidden="true"></span>',
        iconSize: [22, 22],
        iconAnchor: [11, 11],
      }),
    }).addTo(mapRef.current).bindTooltip('Sua localização');
  }, [location]);

  const fit = () => {
    const bounds = journey ? L.latLngBounds(journey.path) : layer.current?.getBounds();
    if (bounds?.isValid()) mapRef.current?.fitBounds(bounds, { padding: [40, 40], maxZoom: 15, animate: !reduced });
    else if (location) mapRef.current?.setView([location.latitude, location.longitude], 14, { animate: !reduced });
    else mapRef.current?.setView(center, DEFAULT_ZOOM, { animate: !reduced });
  };

  const selectStop = (stop) => {
    setSelectedStopId(stop.id);
    setSelectedLineId(null);
    setDemoRouteStopId(null);
    mapRef.current?.setView([stop.latitude, stop.longitude], 15, { animate: !reduced });
  };

  const locationMessage = {
    requesting: 'Solicitando acesso à localização…',
    available: 'Mostrando pontos em até 1,5 km da sua localização.',
    denied: 'Localização não autorizada. Mostrando todos os pontos com coordenadas válidas.',
    unavailable: 'Localização indisponível neste navegador. Mostrando todos os pontos com coordenadas válidas.',
    error: 'Não foi possível obter sua localização. Mostrando todos os pontos com coordenadas válidas.',
  }[locationStatus];

  return (
    <section id="mapa" className="territory-map" aria-labelledby="mapa-title">
      <div className="territory-map__heading">
        <h2 id="mapa-title">Encontre-se<br /><em>em Camaçari.</em></h2>
        <p>Descubra os pontos de ônibus próximos.<br />Veja as linhas e seus percursos no mapa.</p>
      </div>
      <div className="territory-map__workspace">
        <aside className="territory-map__sidebar" aria-label="Pontos e linhas do mapa">
          <label className="map-search">
            <Search size={18} />
            <span className="sr-only">Buscar ponto ou linha no mapa</span>
            <input
              type="search"
              value={q}
              onChange={event => {
                setQ(event.target.value);
                setSelectedStopId(null);
                setSelectedLineId(null);
              }}
              placeholder="Ponto ou linha"
            />
          </label>
          <div className="map-actions">
            <button type="button" onClick={requestLocation} disabled={locating}>
              <Crosshair size={17} />
              {locating ? 'Localizando…' : 'Minha posição'}
            </button>
            <button type="button" onClick={fit} aria-label="Enquadrar pontos ou percurso">
              <Expand size={17} />
            </button>
          </div>
          <p className="map-message" role="status" aria-live="polite">{locationMessage}</p>
          {requestedLineMessage && <p className="map-message" role="status">{requestedLineMessage}</p>}
          {source === 'loading' && <p className="map-source" role="status">Consultando pontos e linhas…</p>}
          {source === 'error' && <p className="map-message" role="alert">Não foi possível consultar os pontos. <button type="button" onClick={() => setAttempt(value => value + 1)}>Tentar novamente</button></p>}
          {locationStatus === 'available' && !nearbyStops.length && source === 'live' && <p className="map-message" role="status">Não há pontos cadastrados a até 1,5 km da sua localização.</p>}
          {source === 'live' && !stops.length && <p className="map-message">Ainda não há pontos com coordenadas disponíveis.</p>}
          {selectedStop && selectedLine ? (
            <div className="map-stop-detail">
              <button type="button" className="map-back" onClick={() => setSelectedLineId(null)}>
                <ArrowLeft size={16} /> Voltar às linhas do ponto
              </button>
              <p className="map-detail-kicker">{selectedStop.name}</p>
              <h3>{selectedLine.code} · {selectedLine.name}</h3>
              <p className="map-message" role="status">Sem rastreamento ou previsão de chegada disponível.</p>
              {journey ? (
                <>
                  <p className="map-source">Sequência de paradas</p>
                  <ol className="map-stop-sequence">
                    {journey.stops.map((stop, index) => (
                      <li key={`${stop.id ?? index}-${stop.sentido}-${index}`} aria-current={sameBusStop(stop, { ...selectedStop, nome: selectedStop.name }) ? 'location' : undefined}>
                        <span className="map-stop-sequence__dot" aria-hidden="true" />
                        <span>{stop.nome}</span>
                        {sameBusStop(stop, { ...selectedStop, nome: selectedStop.name }) && <small>Ponto selecionado</small>}
                      </li>
                    ))}
                  </ol>
                  <p className="map-route-notice">{ROUTE_NOTICE}</p>
                </>
              ) : <p className="map-message" role="status">Percurso indisponível: falta uma geometria viária adequada para esta linha.</p>}
            </div>
          ) : selectedStop ? (
            <div className="map-stop-detail">
              <button type="button" className="map-clear-selection" aria-label="Limpar seleção do ponto" onClick={() => setSelectedStopId(null)}><X size={18} /></button>
              <p className="map-detail-kicker">Ponto selecionado</p>
              <h3>{selectedStop.name}</h3>
              <p className="map-source">Linhas que passam neste ponto</p>
              {selectedStop.lines.length ? (
                <ul className="map-lines">
                  {selectedStop.lines.map(line => (
                    <li key={line.id}>
                      <button type="button" onClick={() => setSelectedLineId(String(line.id))}>
                        <span className="map-line-code">{line.code}</span>
                        <span>{line.name}<small>Ver percurso e paradas</small></span>
                        <ArrowLeft className="map-line-open" size={16} aria-hidden="true" />
                      </button>
                    </li>
                  ))}
                </ul>
              ) : (
                <div className="map-demo-route">
                  <p className="map-message">Nenhuma linha oficial está vinculada a este ponto.</p>
                  {demoDestination && <button type="button" className="btn btn-secondary" onClick={() => setDemoRouteStopId(demoRouteActive ? null : selectedStop.id)}>
                    {demoRouteActive ? 'Ocultar exemplo' : 'Ver exemplo demonstrativo'}
                  </button>}
                  {demoRouteActive && demoDestination && <p className="map-route-notice" role="status"><strong>Exemplo fictício para apresentação.</strong> A linha reta pontilhada liga dois pontos apenas para demonstrar a interface; não representa itinerário oficial e não deve orientar viagens.</p>}
                </div>
              )}
              <p className="map-message" role="status">Sem rastreamento ou previsão de chegada disponível.</p>
            </div>
          ) : (
            <>
              <h3 className="map-panel-title">Pontos de ônibus</h3>
              <p className="map-source">Selecione uma bolinha no mapa ou um ponto nesta lista.</p>
              <ul className="map-lines map-stop-list">
                {filteredStops.map(stop => (
                  <li key={stop.id}>
                    <button type="button" onClick={() => selectStop(stop)}>
                      <span className="map-stop-list__dot" aria-hidden="true" />
                      <span>{stop.name}<small>{stop.lines.length} {stop.lines.length === 1 ? 'linha' : 'linhas'}</small></span>
                    </button>
                  </li>
                ))}
              </ul>
              {source === 'live' && filteredStops.length === 0 && stops.length > 0 && <p className="map-message">Nenhum ponto corresponde à busca.</p>}
            </>
          )}
          <p className="map-legend"><span className="map-legend__stop" />Ponto de ônibus<br /><span className="map-legend__route" />{ROUTE_NOTICE}<br />Sem rastreamento em tempo real.</p>
        </aside>
        <div className="territory-map__canvas-wrap">
          <div ref={canvas} className="territory-map__canvas" aria-label="Mapa interativo dos pontos de ônibus em Camaçari" />
          {tileError && <div className="map-tile-notice" role="status">A base cartográfica não carregou completamente. Verifique sua conexão.</div>}
          {selectedStop && (
            <div className="map-selection">
              <div><strong>{selectedStop.name}</strong><p>{selectedLine ? `${selectedLine.code} · ${selectedLine.name}` : `${selectedStop.lines.length} ${selectedStop.lines.length === 1 ? 'linha vinculada' : 'linhas vinculadas'}`}</p></div>
              <button type="button" onClick={() => { setSelectedStopId(null); setSelectedLineId(null); }} aria-label="Limpar seleção"><X size={20} /></button>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
