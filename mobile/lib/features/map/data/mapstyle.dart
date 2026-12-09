// Vantora map style — the same as the web (web/src/shared/lib/mapstyle.ts): OpenStreetMap data,
// our own colours (light, dark, and the darker green-grey navigation look), 3D buildings close in.
// When the Vantora server has its offline map of Zimbabwe, every map uses it, so maps work with
// no internet as long as the server can be reached (otherwise OpenFreeMap, which needs no key).
// Map tiles already seen are also kept by the map itself for offline use.
import 'dart:convert';

import 'package:http/http.dart' as http;

import 'package:coreops/core/api/api.dart';

const zimSouthWest = [-22.9, 24.6]; // lat, lng
const zimNorthEast = [-15.1, 33.7];

/// The server's offline map, checked once per run.
class LocalMap {
  static bool? available;
  static bool fonts = false;
  static Future<void> check() async {
    if (available != null) return;
    try {
      final r = await http.get(Uri.parse('${Session.i.server}/map/local.json')).timeout(const Duration(seconds: 3));
      final j = jsonDecode(r.body) as Map;
      available = r.statusCode == 200 && j['available'] == true;
      fonts = j['fonts'] == true;
    } catch (_) {
      available = false;
    }
  }
}

enum MapLook { light, dark, nav }

const _palettes = {
  MapLook.dark: {'land': '#2f2f32', 'land2': '#333336', 'park': '#2c312e', 'water': '#1f2023', 'build': '#3a3a3e', 'minor': '#46464b', 'major': '#5a5a60', 'motorway': '#6c6c73',
    'rail': '#3f3f44', 'border': '#6a6a72', 'label': '#9a9aa4', 'label2': '#7a7a84', 'halo': '#232326'},
  MapLook.light: {'land': '#f1f1f3', 'land2': '#ececef', 'park': '#e6ebe6', 'water': '#d5d8de', 'build': '#e2e2e6', 'minor': '#ffffff', 'major': '#ffffff', 'motorway': '#fbfbfd',
    'rail': '#d8d8dd', 'border': '#a0a0aa', 'label': '#5d5d66', 'label2': '#8a8a94', 'halo': '#f7f7f9'},
  MapLook.nav: {'land': '#3f4b45', 'land2': '#43504a', 'park': '#3b4842', 'water': '#323d38', 'build': '#4a5751', 'minor': '#5a6862', 'major': '#75847c', 'motorway': '#8c9a93',
    'rail': '#52605a', 'border': '#7b8882', 'label': '#d4dcd7', 'label2': '#a9b5ae', 'halo': '#36423c'},
};

String coreOpsStyle({required bool dark, MapLook? look}) {
  final c = _palettes[look ?? (dark ? MapLook.dark : MapLook.light)]!;
  final local = LocalMap.available == true;
  final server = Session.i.server;
  Map<String, dynamic> road(String id, List<String> classes, String color, List<num> w) => {
        'id': id, 'type': 'line', 'source': 'osm', 'source-layer': 'transportation',
        'filter': ['in', ['get', 'class'], ['literal', classes]],
        'layout': {'line-cap': 'round', 'line-join': 'round'},
        'paint': {'line-color': color, 'line-width': ['interpolate', ['exponential', 1.5], ['zoom'], 5, w[0], 10, w[1], 14, w[2], 18, w[3]]},
      };
  const font = ['Noto Sans Regular'], bold = ['Noto Sans Bold'];
  Map<String, dynamic> label(Map<String, dynamic> m, String color, num halo) => {...m, 'paint': {'text-color': color, 'text-halo-color': c['halo'], 'text-halo-width': halo}};
  return jsonEncode({
    'version': 8,
    'name': 'Vantora ${(look ?? (dark ? MapLook.dark : MapLook.light)).name}',
    'glyphs': local && LocalMap.fonts ? '$server/map/fonts/{fontstack}/{range}.pbf' : 'https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf',
    'sources': {
      'osm': local
          ? {'type': 'vector', 'tiles': ['$server/map/tiles/{z}/{x}/{y}.pbf'], 'minzoom': 0, 'maxzoom': 14, 'bounds': [24.6, -22.9, 33.7, -15.1],
              'attribution': '© OpenStreetMap contributors · offline map on this server'}
          : {'type': 'vector', 'url': 'https://tiles.openfreemap.org/planet', 'attribution': '© OpenStreetMap contributors · OpenFreeMap'},
    },
    'layers': [
      {'id': 'background', 'type': 'background', 'paint': {'background-color': c['land']}},
      {'id': 'landuse', 'type': 'fill', 'source': 'osm', 'source-layer': 'landuse', 'paint': {'fill-color': c['land2']}},
      {'id': 'park', 'type': 'fill', 'source': 'osm', 'source-layer': 'park', 'paint': {'fill-color': c['park']}},
      {'id': 'landcover-wood', 'type': 'fill', 'source': 'osm', 'source-layer': 'landcover',
        'filter': ['in', ['get', 'class'], ['literal', ['wood', 'forest', 'grass']]], 'paint': {'fill-color': c['park'], 'fill-opacity': 0.6}},
      {'id': 'water', 'type': 'fill', 'source': 'osm', 'source-layer': 'water', 'paint': {'fill-color': c['water']}},
      {'id': 'waterway', 'type': 'line', 'source': 'osm', 'source-layer': 'waterway', 'paint': {'line-color': c['water'], 'line-width': ['interpolate', ['linear'], ['zoom'], 8, 0.5, 14, 3]}},
      {'id': 'building', 'type': 'fill-extrusion', 'source': 'osm', 'source-layer': 'building', 'minzoom': 13,
        'paint': {'fill-extrusion-color': c['build'], 'fill-extrusion-opacity': 0.85,
          'fill-extrusion-height': ['interpolate', ['linear'], ['zoom'], 13, 0, 15, ['coalesce', ['get', 'render_height'], 6]],
          'fill-extrusion-base': ['coalesce', ['get', 'render_min_height'], 0]}},
      road('road-path', ['path', 'track'], c['minor']!, [0, 0.3, 1, 2]),
      road('road-minor', ['minor', 'service'], c['minor']!, [0, 0.6, 3, 12]),
      road('road-tertiary', ['tertiary', 'secondary'], c['major']!, [0.3, 1.2, 4, 16]),
      road('road-primary', ['primary', 'trunk'], c['major']!, [0.6, 1.8, 6, 20]),
      road('road-motorway', ['motorway'], c['motorway']!, [0.8, 2.2, 7, 22]),
      road('rail', ['rail'], c['rail']!, [0.3, 0.6, 1.2, 2]),
      {'id': 'boundary-country', 'type': 'line', 'source': 'osm', 'source-layer': 'boundary', 'filter': ['==', ['get', 'admin_level'], 2],
        'paint': {'line-color': c['border'], 'line-width': 1.2, 'line-dasharray': [3, 2]}},
      {'id': 'boundary-province', 'type': 'line', 'source': 'osm', 'source-layer': 'boundary', 'filter': ['==', ['get', 'admin_level'], 4],
        'paint': {'line-color': c['border'], 'line-width': 0.6, 'line-opacity': 0.5, 'line-dasharray': [2, 2]}},
      label({'id': 'road-label', 'type': 'symbol', 'source': 'osm', 'source-layer': 'transportation_name', 'minzoom': 13,
        'layout': {'symbol-placement': 'line', 'text-field': ['get', 'name'], 'text-font': font, 'text-size': 11}}, c['label2']!, 1.2),
      label({'id': 'water-label', 'type': 'symbol', 'source': 'osm', 'source-layer': 'water_name',
        'layout': {'text-field': ['get', 'name'], 'text-font': font, 'text-size': 11}}, c['label2']!, 1),
      label({'id': 'place-small', 'type': 'symbol', 'source': 'osm', 'source-layer': 'place', 'minzoom': 10,
        'filter': ['in', ['get', 'class'], ['literal', ['village', 'suburb', 'neighbourhood', 'hamlet']]],
        'layout': {'text-field': ['get', 'name'], 'text-font': font, 'text-size': 11}}, c['label2']!, 1.2),
      label({'id': 'place-town', 'type': 'symbol', 'source': 'osm', 'source-layer': 'place', 'minzoom': 7, 'filter': ['==', ['get', 'class'], 'town'],
        'layout': {'text-field': ['get', 'name'], 'text-font': font, 'text-size': 12}}, c['label']!, 1.4),
      label({'id': 'place-city', 'type': 'symbol', 'source': 'osm', 'source-layer': 'place', 'filter': ['==', ['get', 'class'], 'city'],
        'layout': {'text-field': ['get', 'name'], 'text-font': bold, 'text-size': ['interpolate', ['linear'], ['zoom'], 5, 11, 10, 15]}}, c['label']!, 1.6),
    ],
  });
}
