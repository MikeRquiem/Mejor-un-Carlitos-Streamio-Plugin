const fs = require('fs');
const path = require('path');

const DATA_DIR = path.join(__dirname, '..', 'data');
const CACHE_PATH = path.join(DATA_DIR, 'meta_cache.json');
const CINEMETA_BASE = 'https://v3-cinemeta.strem.io/meta/movie';
const TMDB_BASE = 'https://api.themoviedb.org/3';
const CONCURRENCY = 8;
const REQUEST_TIMEOUT_MS = 12000;
const MAX_ATTEMPTS = 3;
const STALE_FOUND_DAYS = 90;
const STALE_MISSING_DAYS = 14;
const FORCE = process.argv.includes('--force');

const TMDB_API_KEY = String(process.env.TMDB_API_KEY || '').trim();
const TMDB_IS_BEARER = TMDB_API_KEY.startsWith('eyJ') || TMDB_API_KEY.split('.').length === 3;
const TMDB_PRIMARY_LANG = String(process.env.TMDB_LANGUAGE || 'es-MX').trim() || 'es-MX';
const TMDB_FALLBACK_LANG = TMDB_PRIMARY_LANG === 'es-ES' ? 'es-MX' : 'es-ES';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function readJson(filename, fallback) {
    const filePath = path.join(DATA_DIR, filename);
    if (!fs.existsSync(filePath)) return fallback;
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
}

function collectUniqueIds() {
    const oscarsCategorias = readJson('oscars_categorias.json', {});
    const premiosFestivales = readJson('premios_festivales.json', {});
    const oscarsNominados = readJson('oscars_nominados.json', []);

    const ids = new Set();
    for (const list of Object.values(oscarsCategorias)) {
        for (const m of list || []) {
            if (m && /^tt\d{5,10}$/.test(m.id)) ids.add(m.id);
        }
    }
    for (const list of Object.values(premiosFestivales)) {
        for (const m of list || []) {
            if (m && /^tt\d{5,10}$/.test(m.id)) ids.add(m.id);
        }
    }
    for (const m of oscarsNominados || []) {
        if (m && /^tt\d{5,10}$/.test(m.id)) ids.add(m.id);
    }

    return Array.from(ids).sort();
}

function isSpanishLang(lang) {
    return typeof lang === 'string' && /^es(-|$)/i.test(lang);
}

function isFresh(entry, nowMs) {
    if (!entry || !entry.updatedAt) return false;
    const ageDays = (nowMs - Date.parse(entry.updatedAt)) / (1000 * 60 * 60 * 24);
    if (!Number.isFinite(ageDays)) return false;

    // Si se configuró TMDB_API_KEY, volver a consultar entradas que aún no tengan texto en español
    if (TMDB_API_KEY && !entry.notFound && !isSpanishLang(entry.lang)) {
        return false;
    }

    return entry.notFound ? ageDays < STALE_MISSING_DAYS : ageDays < STALE_FOUND_DAYS;
}

function cleanUrl(value) {
    if (typeof value !== 'string') return undefined;
    const trimmed = value.trim();
    return /^https?:\/\//i.test(trimmed) ? trimmed : undefined;
}

function extractCinemetaMeta(rawMeta) {
    if (!rawMeta || typeof rawMeta !== 'object') return null;

    const entry = {};

    if (typeof rawMeta.description === 'string' && rawMeta.description.trim()) {
        entry.description = rawMeta.description.trim();
    }
    if (rawMeta.imdbRating !== undefined && rawMeta.imdbRating !== null && String(rawMeta.imdbRating).trim()) {
        entry.imdbRating = String(rawMeta.imdbRating).trim();
    }
    if (typeof rawMeta.runtime === 'string' && rawMeta.runtime.trim()) {
        entry.runtime = rawMeta.runtime.trim();
    }
    if (Array.isArray(rawMeta.genres)) {
        const genres = rawMeta.genres
            .map((g) => String(g || '').trim())
            .filter(Boolean);
        if (genres.length > 0) entry.genres = genres;
    }

    const background = cleanUrl(rawMeta.background);
    if (background) entry.background = background;

    const logo = cleanUrl(rawMeta.logo);
    if (logo) entry.logo = logo;

    const hasUsefulField = Boolean(
        entry.description ||
        entry.imdbRating ||
        entry.runtime ||
        entry.genres ||
        entry.background ||
        entry.logo
    );

    return hasUsefulField ? entry : null;
}

async function fetchJson(url, headers = {}, attempt = 1) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    try {
        const res = await fetch(url, {
            signal: controller.signal,
            headers: { Accept: 'application/json', ...headers }
        });

        if (res.status === 404) return { ok: false, status: 404, notFound: true };
        if (res.status === 401) return { ok: false, status: 401, unauthorized: true, error: 'HTTP 401 Unauthorized' };

        if ((res.status === 429 || res.status >= 500) && attempt < MAX_ATTEMPTS) {
            const retryAfter = Number(res.headers.get('retry-after'));
            const waitMs = Number.isFinite(retryAfter) && retryAfter > 0
                ? retryAfter * 1000
                : attempt * 900;
            await sleep(waitMs);
            return fetchJson(url, headers, attempt + 1);
        }

        if (!res.ok) {
            return { ok: false, status: res.status, error: `HTTP ${res.status}` };
        }

        return { ok: true, status: res.status, data: await res.json() };
    } catch (err) {
        if (attempt < MAX_ATTEMPTS && (err.name === 'AbortError' || err.name === 'TypeError')) {
            await sleep(attempt * 900);
            return fetchJson(url, headers, attempt + 1);
        }
        return { ok: false, error: err.message || err.name };
    } finally {
        clearTimeout(timer);
    }
}

function buildTmdbRequest(pathname, params = {}) {
    const url = new URL(`${TMDB_BASE}${pathname}`);
    for (const [k, v] of Object.entries(params)) {
        if (v !== undefined && v !== null) url.searchParams.set(k, String(v));
    }
    const headers = {};
    if (TMDB_IS_BEARER) {
        headers.Authorization = `Bearer ${TMDB_API_KEY}`;
    } else {
        url.searchParams.set('api_key', TMDB_API_KEY);
    }
    return { url: url.toString(), headers };
}

async function fetchTmdbGenreMap(lang) {
    const { url, headers } = buildTmdbRequest('/genre/movie/list', { language: lang });
    const res = await fetchJson(url, headers);
    if (res.unauthorized) {
        throw new Error('TMDB_API_KEY inválida (HTTP 401). Verifica tu API Key v3 o Read Access Token v4.');
    }
    if (!res.ok) {
        throw new Error(`No se pudo cargar la lista de géneros de TMDB (${lang}): ${res.error}`);
    }
    const map = new Map();
    for (const g of res.data?.genres || []) {
        if (g && g.id && g.name) map.set(g.id, String(g.name).trim());
    }
    return map;
}

async function fetchTmdbByImdb(imdbId, lang, genreMap) {
    const { url, headers } = buildTmdbRequest(`/find/${imdbId}`, {
        external_source: 'imdb_id',
        language: lang
    });
    const res = await fetchJson(url, headers);
    if (!res.ok) return res;

    const movie = res.data?.movie_results?.[0];
    if (!movie) return { ok: true, movie: null };

    const overview = typeof movie.overview === 'string' && movie.overview.trim()
        ? movie.overview.trim()
        : undefined;
    const genres = Array.isArray(movie.genre_ids)
        ? movie.genre_ids.map((gid) => genreMap.get(gid)).filter(Boolean)
        : [];

    return {
        ok: true,
        movie: {
            description: overview,
            genres: genres.length > 0 ? genres : undefined,
            lang
        }
    };
}

async function fetchCinemeta(imdbId) {
    const res = await fetchJson(`${CINEMETA_BASE}/${imdbId}.json`);
    if (!res.ok) return res;
    return { ok: true, meta: extractCinemetaMeta(res.data?.meta || null) };
}

function hasAnyField(entry) {
    return Boolean(
        entry.description ||
        entry.imdbRating ||
        entry.runtime ||
        entry.genres ||
        entry.background ||
        entry.logo
    );
}

async function enrichOne(imdbId, existingEntry, tmdbGenres, nowIso) {
    const prev = existingEntry && !existingEntry.notFound ? existingEntry : {};
    const needCinemeta = FORCE || !prev.imdbRating || !prev.runtime || !prev.background || !prev.logo || !prev.description;

    let cinemetaMeta = null;
    let cinemetaError = null;
    let cinemetaNotFound = false;

    if (needCinemeta) {
        const res = await fetchCinemeta(imdbId);
        if (res.ok) {
            cinemetaMeta = res.meta;
            if (!cinemetaMeta) cinemetaNotFound = true;
        } else if (res.notFound) {
            cinemetaNotFound = true;
        } else {
            cinemetaError = res.error;
        }
    }

    const base = {
        ...prev,
        ...(cinemetaMeta || {})
    };
    delete base.notFound;

    let tmdbResult = null;
    let tmdbError = null;

    if (TMDB_API_KEY) {
        const primary = await fetchTmdbByImdb(imdbId, TMDB_PRIMARY_LANG, tmdbGenres.primary);
        if (primary.unauthorized) {
            throw new Error('TMDB_API_KEY inválida (HTTP 401).');
        }
        if (primary.ok && primary.movie) {
            tmdbResult = primary.movie;
            if (!tmdbResult.description) {
                const fallback = await fetchTmdbByImdb(imdbId, TMDB_FALLBACK_LANG, tmdbGenres.fallback);
                if (fallback.ok && fallback.movie) {
                    if (fallback.movie.description) {
                        tmdbResult.description = fallback.movie.description;
                        tmdbResult.lang = TMDB_FALLBACK_LANG;
                    }
                    if (!tmdbResult.genres && fallback.movie.genres) {
                        tmdbResult.genres = fallback.movie.genres;
                    }
                }
            }
        } else if (!primary.ok && !primary.notFound) {
            tmdbError = primary.error;
        }
    }

    const next = { updatedAt: nowIso };
    const description = tmdbResult?.description || base.description;
    const imdbRating = base.imdbRating;
    const runtime = base.runtime;
    const genres = tmdbResult?.genres || base.genres;
    const background = base.background;
    const logo = base.logo;

    if (description) next.description = description;
    if (imdbRating) next.imdbRating = imdbRating;
    if (runtime) next.runtime = runtime;
    if (Array.isArray(genres) && genres.length > 0) next.genres = genres;
    if (background) next.background = background;
    if (logo) next.logo = logo;

    if (tmdbResult?.description) {
        next.lang = tmdbResult.lang;
    } else if (base.description) {
        // Solo conservar lang si la descripción previa ya venía en español; de lo contrario es inglés (Cinemeta)
        next.lang = !cinemetaMeta?.description && isSpanishLang(prev.lang) ? prev.lang : 'en';
    }

    if (hasAnyField(next)) {
        return {
            status: 'ok',
            entry: next,
            spanish: isSpanishLang(next.lang),
            warning: tmdbError || cinemetaError
        };
    }

    if (cinemetaError || tmdbError) {
        return { status: 'error', error: tmdbError || cinemetaError };
    }

    if (cinemetaNotFound || !cinemetaMeta) {
        return { status: 'missing', entry: { notFound: true, updatedAt: nowIso } };
    }

    return { status: 'missing', entry: { notFound: true, updatedAt: nowIso } };
}

async function main() {
    const ids = collectUniqueIds();
    const existingCache = readJson('meta_cache.json', {});
    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();

    const toFetch = FORCE
        ? ids
        : ids.filter((id) => !isFresh(existingCache[id], nowMs));

    const nextCache = {};
    for (const id of ids) {
        if (existingCache[id]) nextCache[id] = existingCache[id];
    }

    let tmdbGenres = null;
    if (TMDB_API_KEY && toFetch.length > 0) {
        console.log(
            `Usando TMDB (${TMDB_PRIMARY_LANG} → ${TMDB_FALLBACK_LANG}) con respaldo Cinemeta...`
        );
        const [primary, fallback] = await Promise.all([
            fetchTmdbGenreMap(TMDB_PRIMARY_LANG),
            fetchTmdbGenreMap(TMDB_FALLBACK_LANG)
        ]);
        tmdbGenres = { primary, fallback };
    } else if (!TMDB_API_KEY) {
        console.log('TMDB_API_KEY no definida: usando únicamente Cinemeta (inglés).');
    }

    console.log(
        `Metadatos: ${ids.length} películas únicas (${ids.length - toFetch.length} en caché vigente, ${toFetch.length} por consultar)...`
    );

    let index = 0;
    let done = 0;
    let enriched = 0;
    let enrichedSpanish = 0;
    let missing = 0;
    let failed = 0;

    async function worker() {
        while (true) {
            const current = index++;
            if (current >= toFetch.length) break;
            const id = toFetch[current];

            const result = await enrichOne(id, existingCache[id], tmdbGenres, nowIso);
            if (result.status === 'ok') {
                nextCache[id] = result.entry;
                enriched += 1;
                if (result.spanish) enrichedSpanish += 1;
                if (result.warning) console.warn(`  [!] ${id} (parcial): ${result.warning}`);
            } else if (result.status === 'missing') {
                nextCache[id] = result.entry;
                missing += 1;
            } else {
                failed += 1;
                console.warn(`  [!] ${id}: ${result.error}`);
            }

            done += 1;
            if (done % 100 === 0 || done === toFetch.length) {
                console.log(`  Progreso: ${done}/${toFetch.length}`);
            }
        }
    }

    if (toFetch.length > 0) {
        const workers = Array.from(
            { length: Math.min(CONCURRENCY, toFetch.length) },
            () => worker()
        );
        await Promise.all(workers);
    }

    const sortedCache = {};
    for (const id of Object.keys(nextCache).sort()) {
        sortedCache[id] = nextCache[id];
    }

    fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.writeFileSync(CACHE_PATH, JSON.stringify(sortedCache), 'utf8');

    const totalWithDesc = Object.values(sortedCache).filter((e) => e && e.description).length;
    const totalSpanish = Object.values(sortedCache).filter((e) => e && isSpanishLang(e.lang)).length;
    console.log(
        `Listo: ${CACHE_PATH} actualizado (nuevas/actualizadas: ${enriched}, en español en esta ejecución: ${enrichedSpanish}, sin datos: ${missing}, errores: ${failed}, total con sinopsis: ${totalWithDesc}/${ids.length}, total en español: ${totalSpanish}/${ids.length})`
    );
}

main().catch((err) => {
    console.error('Error enriqueciendo metadatos:', err);
    process.exit(1);
});
