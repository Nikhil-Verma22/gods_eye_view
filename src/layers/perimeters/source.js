import { msg } from '../../i18n/marker.js';
import { readResponseJsonCapped } from '../../sources/httpBody.js';
import {
  firePerimeterSnapshot,
  normalizeFirePerimeterSnapshot,
} from './records.js';

// Failures stay English data. The Layers panel shows them translated.

const WFIGS_ARCGIS_URL =
  'https://services3.arcgis.com/T4QMspbfLg3qTGWY/arcgis/rest/services/' +
  'WFIGS_Interagency_Perimeters_Current/FeatureServer/0/query?' +
  new URLSearchParams({
    where: '1=1',
    outFields: [
      'poly_IncidentName',
      'attr_UniqueFireIdentifier',
      'attr_IncidentSize',
      'attr_PercentContained',
      'attr_POOState',
      'attr_IncidentTypeCategory',
      'attr_FireDiscoveryDateTime',
      'poly_DateCurrent',
      'poly_PolygonDateTime',
      'attr_FireCause',
      'attr_FireBehaviorGeneral',
      'attr_TotalIncidentPersonnel',
      'attr_POOCounty',
      'attr_EstimatedCostToDate',
      'attr_IncidentComplexityLevel',
      'attr_CpxName',
    ].join(','),
    maxAllowableOffset: '0.001',
    outSR: '4326',
    f: 'geojson',
  }).toString();

/** Request a snapshot through the bounded, same-origin WFIGS proxy, with direct ArcGIS REST fallback on static hosting. */
export function createWfigsPerimeterSource({
  fetchImpl = (...args) => globalThis.fetch(...args),
} = {}) {
  return {
    /**
     * Current perimeters as fires and their pieces (firePerimeterSnapshot).
     * The proxy answers from its last snapshot, marked stale, while WFIGS is
     * unreachable.
     */
    async getSnapshot({ signal } = {}) {
      signal?.throwIfAborted();
      let response;
      try {
        response = await fetchImpl('/api/fire-perimeters', { signal });
      } catch (err) {
        if (signal?.aborted || err?.name === 'AbortError') throw err;
        // Proxy fetch failed (e.g. offline or static hosting)
      }
      if (response && response.ok) {
        const payload = await readResponseJsonCapped(
          response,
          80 * 1024 * 1024,
          signal,
        );
        signal?.throwIfAborted();
        if (!Array.isArray(payload?.rows))
          throw new Error(msg('Malformed perimeter snapshot'));
        const fetchedAt = Number.isFinite(payload.fetchedAt)
          ? payload.fetchedAt
          : null;
        return firePerimeterSnapshot(payload.rows, {
          fetchedAt,
          stale: payload.stale === true,
        });
      }
      if (response && response.status !== 404) {
        throw new Error(`WFIGS HTTP ${response.status}`);
      }

      // Static hosting / direct fallback: ArcGIS REST FeatureServer with CORS
      signal?.throwIfAborted();
      const directResponse = await fetchImpl(WFIGS_ARCGIS_URL, { signal });
      if (!directResponse.ok)
        throw new Error(`WFIGS HTTP ${directResponse.status}`);
      const geojson = await readResponseJsonCapped(
        directResponse,
        80 * 1024 * 1024,
        signal,
      );
      signal?.throwIfAborted();
      const rows = normalizeFirePerimeterSnapshot(geojson);
      if (!Array.isArray(rows))
        throw new Error(msg('Malformed perimeter snapshot'));
      return firePerimeterSnapshot(rows, {
        fetchedAt: Date.now(),
        stale: false,
      });
    },
  };
}
