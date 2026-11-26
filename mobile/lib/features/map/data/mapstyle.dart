// CoreOps map style (same as the web): OpenStreetMap data from OpenFreeMap, our own colours,
// dark and light. Used with MapLibre. Zimbabwe-only bounds are set on the map widget.
import 'dart:convert';

const zimSouthWest = [-22.9, 24.6]; // lat, lng
const zimNorthEast = [-15.1, 33.7];

String coreOpsStyle({required bool dark}) {
  final c = dark
      ? {'land': '#2f2f32', 'land2': '#333336', 'park': '#2c312e', 'water': '#1f2023', 'build': '#3a3a3e', 'minor': '#46464b', 'major': '#5a5a60', 'motorway': '#6c6c73',
          'rail': '#3f3f44', 'border': '#6a6a72', 'label': '#9a9aa4', 'label2': '#7a7a84', 'halo': '#232326'}
      : {'land': '#f1f1f3', 'land2': '#ececef', 'park': '#e6ebe6', 'water': '#d5d8de', 'build': '#e2e2e6', 'minor': '#ffffff', 'major': '#ffffff', 'motorway': '#fbfbfd',
          'rail': '#d8d8dd', 'border': '#a0a0aa', 'label': '#5d5d66', 'label2': '#8a8a94', 'halo': '#f7f7f9'};
  Map<String, dynamic> road(String id, List<String> classes, String color, List<num> w) => {
        'id': id, 'type': 'line', 'source': 'osm', 'source-layer': 'transportation',
        'filter': ['in', ['get', 'class'], ['literal', classes]],
        'layout': {'line-cap': 'round', 'line-join': 'round'},
        'paint': {'line-color': color, 'line-width': ['interpolate', ['exponential', 1.5], ['zoom'], 5, w[0], 10, w[1], 14, w[2], 18, w[3]]},
      };
  const font = ['Noto Sans Regular'], bold = ['Noto Sans Bold'];
  return jsonEncode({
    'version': 8,
    'glyphs': 'https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf',
    'sources': {'osm': {'type': 'vector', 'url': 'https://tiles.openfreemap.org/planet', 'attribution': '© OpenStreetMap contributors · OpenFreeMap'}},
    'layers': [
      {'id': 'background', 'type': 'background', 'paint': {'background-color': c['land']}},
      {'id': 'landuse', 'type': 'fill', 'source': 'osm', 'source-layer': 'landuse', 'paint': {'fill-color': c['land2']}},
      {'id': 'park', 'type': 'fill', 'source': 'osm', 'source-layer': 'park', 'paint': {'fill-color': c['park']}},
      {'id': 'water', 'type': 'fill', 'source': 'osm', 'source-layer': 'water', 'paint': {'fill-color': c['water']}},
      {'id': 'waterway', 'type': 'line', 'source': 'osm', 'source-layer': 'waterway', 'paint': {'line-color': c['water'], 'line-width': ['interpolate', ['linear'], ['zoom'], 8, 0.5, 14, 3]}},
      {'id': 'building', 'type': 'fill', 'source': 'osm', 'source-layer': 'building', 'minzoom': 13, 'paint': {'fill-color': c['build'], 'fill-opacity': 0.8}},
      road('road-path', ['path', 'track'], c['minor']!, [0, 0.3, 1, 2]),
      road('road-minor', ['minor', 'service'], c['minor']!, [0, 0.6, 3, 12]),
      road('road-tertiary', ['tertiary', 'secondary'], c['major']!, [0.3, 1.2, 4, 16]),
      road('road-primary', ['primary', 'trunk'], c['major']!, [0.6, 1.8, 6, 20]),
      road('road-motorway', ['motorway'], c['motorway']!, [0.8, 2.2, 7, 22]),
      road('rail', ['rail'], c['rail']!, [0.3, 0.6, 1.2, 2]),
      {'id': 'boundary-country', 'type': 'line', 'source': 'osm', 'source-layer': 'boundary', 'filter': ['==', ['get', 'admin_level'], 2],
        'paint': {'line-color': c['border'], 'line-width': 1.2, 'line-dasharray': [3, 2]}},
      {'id': 'road-label', 'type': 'symbol', 'source': 'osm', 'source-layer': 'transportation_name', 'minzoom': 13,
        'layout': {'symbol-placement': 'line', 'text-field': ['get', 'name'], 'text-font': font, 'text-size': 11},
        'paint': {'text-color': c['label2'], 'text-halo-color': c['halo'], 'text-halo-width': 1.2}},
      {'id': 'place-small', 'type': 'symbol', 'source': 'osm', 'source-layer': 'place', 'minzoom': 10,
        'filter': ['in', ['get', 'class'], ['literal', ['village', 'suburb', 'neighbourhood']]],
        'layout': {'text-field': ['get', 'name'], 'text-font': font, 'text-size': 11}, 'paint': {'text-color': c['label2'], 'text-halo-color': c['halo'], 'text-halo-width': 1.2}},
      {'id': 'place-town', 'type': 'symbol', 'source': 'osm', 'source-layer': 'place', 'minzoom': 7, 'filter': ['==', ['get', 'class'], 'town'],
        'layout': {'text-field': ['get', 'name'], 'text-font': font, 'text-size': 12}, 'paint': {'text-color': c['label'], 'text-halo-color': c['halo'], 'text-halo-width': 1.4}},
      {'id': 'place-city', 'type': 'symbol', 'source': 'osm', 'source-layer': 'place', 'filter': ['==', ['get', 'class'], 'city'],
        'layout': {'text-field': ['get', 'name'], 'text-font': bold, 'text-size': ['interpolate', ['linear'], ['zoom'], 5, 11, 10, 15]},
        'paint': {'text-color': c['label'], 'text-halo-color': c['halo'], 'text-halo-width': 1.6}},
    ],
  });
}
