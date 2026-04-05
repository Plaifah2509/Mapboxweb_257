// =====================================
// Token
// =====================================
mapboxgl.accessToken = "pk.eyJ1IjoicGxhaWZhaDI1IiwiYSI6ImNtbjJ5bHF0ODE0NDAycnI0ZzRqY3djbHoifQ.UT-8l03NSkUau6VDblx2ig";

// =====================================
// 1) Create Map
// =====================================
const map = new mapboxgl.Map({
    container: 'map',
    style: 'mapbox://styles/mapbox/streets-v12',
    center: [100.5, 13.7],
    zoom: 6,
    projection: 'mercator'
});

map.addControl(new mapboxgl.NavigationControl(), 'top-right');
map.addControl(new mapboxgl.ScaleControl(), 'bottom-left');

map.on('zoom', () => {
    const badge = document.getElementById('zoom-badge');
    if (badge) badge.textContent = `Zoom: ${map.getZoom().toFixed(1)}`;
});

// =====================================
// 2) Overpass fetch helper
// =====================================
const OVERPASS_URL = 'https://overpass-api.de/api/interpreter';

async function fetchOverpass(query) {
    const res = await fetch(OVERPASS_URL, {
        method: 'POST',
        body: `data=${encodeURIComponent(query)}`
    });
    const json = await res.json();
    return json.elements || [];
}

// Build a node lookup map {id: [lon, lat]}
function buildNodeMap(elements) {
    const nodes = {};
    elements.forEach(el => {
        if (el.type === 'node') nodes[el.id] = [el.lon, el.lat];
    });
    return nodes;
}

// Convert OSM ways → GeoJSON LineString FeatureCollection
function waysToGeoJSON(elements) {
    const nodeMap = buildNodeMap(elements);
    const features = elements
        .filter(el => el.type === 'way' && el.nodes && el.nodes.length >= 2)
        .map(el => {
            const coords = el.nodes
                .map(nid => nodeMap[nid])
                .filter(Boolean);
            if (coords.length < 2) return null;
            return {
                type: 'Feature',
                geometry: { type: 'LineString', coordinates: coords },
                properties: {
                    id: el.id,
                    name: el.tags?.name || el.tags?.['name:th'] || '',
                    name_en: el.tags?.['name:en'] || '',
                    railway: el.tags?.railway || '',
                    usage: el.tags?.usage || '',
                    operator: el.tags?.operator || '',
                    gauge: el.tags?.gauge || '',
                    ref: el.tags?.ref || '',
                    colour: el.tags?.colour || ''
                }
            };
        })
        .filter(Boolean);

    return { type: 'FeatureCollection', features };
}

// =====================================
// 3) Fetch: National Railway (SRT)
//    railway=rail (main lines, branch lines)
// =====================================
async function fetchRailLines() {
    const query = `
        [out:json][timeout:90];
        area["ISO3166-1"="TH"]->.th;
        (
          way[railway=rail](area.th);
          way[railway=narrow_gauge](area.th);
          way[railway=light_rail](area.th);
        );
        out geom;
    `;
    const res = await fetch(OVERPASS_URL, {
        method: 'POST',
        body: `data=${encodeURIComponent(query)}`
    });
    const json = await res.json();
    // Use geometry directly from out geom
    const features = (json.elements || [])
        .filter(el => el.type === 'way' && el.geometry && el.geometry.length >= 2)
        .map(el => ({
            type: 'Feature',
            geometry: {
                type: 'LineString',
                coordinates: el.geometry.map(pt => [pt.lon, pt.lat])
            },
            properties: {
                id: el.id,
                name: el.tags?.name || el.tags?.['name:th'] || '',
                name_en: el.tags?.['name:en'] || '',
                railway: el.tags?.railway || 'rail',
                usage: el.tags?.usage || '',
                operator: el.tags?.operator || '',
                gauge: el.tags?.gauge || '',
                electrified: el.tags?.electrified || 'no'
            }
        }));
    return { type: 'FeatureCollection', features };
}

// =====================================
// 4) Fetch: Metro / BTS / MRT / Monorail
//    railway=subway, monorail, light_rail (electric urban)
// =====================================
async function fetchMetroLines() {
    const query = `
        [out:json][timeout:60];
        area["ISO3166-1"="TH"]->.th;
        (
          way[railway=subway](area.th);
          way[railway=monorail](area.th);
          way[route=light_rail](area.th);
        );
        out geom;
    `;
    const res = await fetch(OVERPASS_URL, {
        method: 'POST',
        body: `data=${encodeURIComponent(query)}`
    });
    const json = await res.json();
    const features = (json.elements || [])
        .filter(el => el.type === 'way' && el.geometry && el.geometry.length >= 2)
        .map(el => ({
            type: 'Feature',
            geometry: {
                type: 'LineString',
                coordinates: el.geometry.map(pt => [pt.lon, pt.lat])
            },
            properties: {
                id: el.id,
                name: el.tags?.name || el.tags?.['name:th'] || '',
                name_en: el.tags?.['name:en'] || '',
                railway: el.tags?.railway || '',
                operator: el.tags?.operator || '',
                ref: el.tags?.ref || '',
                colour: el.tags?.colour || ''
            }
        }));
    return { type: 'FeatureCollection', features };
}

// =====================================
// 5) Add Line Layer
// =====================================
function addLineLayer(sourceId, layerId, geojson, color, width, dasharray) {
    if (map.getSource(sourceId)) {
        map.getSource(sourceId).setData(geojson);
        return;
    }

    map.addSource(sourceId, { type: 'geojson', data: geojson });

    // Casing (white outline) for readability
    map.addLayer({
        id: `${layerId}-casing`,
        type: 'line',
        source: sourceId,
        layout: { 'line-join': 'round', 'line-cap': 'round' },
        paint: {
            'line-color': '#ffffff',
            'line-width': ['interpolate', ['linear'], ['zoom'], 4, width + 2, 10, width + 4, 14, width + 6],
            'line-opacity': 0.6
        }
    });

    // Main line
    const paint = {
        'line-color': color,
        'line-width': ['interpolate', ['linear'], ['zoom'], 4, width, 10, width + 2, 14, width + 4],
        'line-opacity': 0.95
    };
    if (dasharray) paint['line-dasharray'] = dasharray;

    map.addLayer({
        id: layerId,
        type: 'line',
        source: sourceId,
        layout: { 'line-join': 'round', 'line-cap': 'round' },
        paint
    });
}

// =====================================
// 6) Popup on click
// =====================================
function setupLinePopup(layerId, emoji, color) {
    map.on('click', layerId, (e) => {
        const p = e.features[0]?.properties || {};
        const name = p.name || p.name_en || '(ไม่มีชื่อ)';
        const rows = [
            p.name_en && p.name   ? `<div style="font-size:11px;color:#888">${p.name_en}</div>` : '',
            p.railway             ? `<div style="font-size:11px;color:#555;margin-top:4px">🛤 ประเภท: ${p.railway}</div>` : '',
            p.operator            ? `<div style="font-size:11px;color:#555">ผู้ดำเนินการ: ${p.operator}</div>` : '',
            p.gauge               ? `<div style="font-size:11px;color:#555">Gauge: ${p.gauge} mm</div>` : '',
            p.electrified && p.electrified !== 'no' ? `<div style="font-size:11px;color:#555">⚡ Electrified: ${p.electrified}</div>` : '',
            p.ref                 ? `<div style="font-size:11px;color:#555">สาย: ${p.ref}</div>` : '',
        ].join('');

        new mapboxgl.Popup({ maxWidth: '280px' })
            .setLngLat(e.lngLat)
            .setHTML(`
                <div style="font-family:'IBM Plex Sans Thai',sans-serif;padding:4px 2px;line-height:1.6">
                    <div style="font-size:10px;font-weight:700;color:${color};letter-spacing:0.08em;text-transform:uppercase;margin-bottom:4px">${emoji} Rail Line</div>
                    <div style="font-size:13px;font-weight:700;color:#111">${name}</div>
                    ${rows}
                </div>
            `)
            .addTo(map);
    });

    map.on('mouseenter', layerId, () => { map.getCanvas().style.cursor = 'pointer'; });
    map.on('mouseleave', layerId, () => { map.getCanvas().style.cursor = ''; });
}

// =====================================
// 7) Toggle visibility
// =====================================
window.toggleLayer = function(layerId, visible) {
    const vis = visible ? 'visible' : 'none';
    [`${layerId}-casing`, layerId].forEach(id => {
        try { map.setLayoutProperty(id, 'visibility', vis); } catch (e) {}
    });
};

// =====================================
// 8) Load
// =====================================
map.on('load', async () => {
    const loadingText = document.getElementById('loading-text');

    try {
        // National railway
        loadingText.textContent = 'กำลังโหลดเส้นทางรถไฟแห่งชาติ…';
        const railGeoJSON = await fetchRailLines();
        document.getElementById('rail-count').textContent = railGeoJSON.features.length.toLocaleString() + ' เส้น';
        addLineLayer('rail-src', 'rail-layer', railGeoJSON, '#dc2626', 2);
        setupLinePopup('rail-layer', '#dc2626');

        // Metro / BTS / MRT
        loadingText.textContent = 'กำลังโหลดเส้นทางรถไฟฟ้า BTS/MRT…';
        const metroGeoJSON = await fetchMetroLines();
        document.getElementById('metro-count').textContent = metroGeoJSON.features.length.toLocaleString() + ' เส้น';
        addLineLayer('metro-src', 'metro-layer', metroGeoJSON, '#7c3aed', 3);
        setupLinePopup('metro-layer', '#7c3aed');

        console.log(` Rail: ${railGeoJSON.features.length}, Metro: ${metroGeoJSON.features.length}`);
    } catch (err) {
        console.error('Fetch error:', err);
        document.getElementById('loading-text').textContent = '⚠️ โหลดข้อมูลไม่สำเร็จ กรุณาลองใหม่';
    } finally {
        setTimeout(() => {
            document.getElementById('loading-overlay').classList.add('hidden');
        }, 500);
    }
});
