const fs = require('fs');
const path = require('path');

const DATA_DIR = path.join(__dirname, '..', 'data');
const SPARQL_ENDPOINT = 'https://query.wikidata.org/sparql';
const API_ENDPOINT = 'https://www.wikidata.org/w/api.php';
const USER_AGENT = 'stremio-premios-addon/2.0 (https://github.com/stremio-premios-addon)';

// Categorías de los Premios Óscar (IDs verificados en Wikidata)
const OSCAR_CATEGORIES = [
    { key: 'mejor_pelicula', label: 'Mejor Película', qid: 'Q102427' },
    { key: 'mejor_direccion', label: 'Mejor Dirección', qid: 'Q103360' },
    { key: 'mejor_pelicula_internacional', label: 'Mejor Película Internacional', qid: 'Q105304' },
    { key: 'mejor_pelicula_animada', label: 'Mejor Película Animada', qid: 'Q106800' },
    { key: 'mejor_guion_original', label: 'Mejor Guion Original', qid: 'Q41417' },
    { key: 'mejor_guion_adaptado', label: 'Mejor Guion Adaptado', qid: 'Q107258' },
    { key: 'mejor_fotografia', label: 'Mejor Fotografía', qid: 'Q131520' },
    { key: 'mejor_documental', label: 'Mejor Documental', qid: 'Q111332' },
    { key: 'mejor_banda_sonora', label: 'Mejor Banda Sonora', qid: 'Q488651' },
    { key: 'mejores_efectos_visuales', label: 'Mejores Efectos Visuales', qid: 'Q393686' }
];

// Premios y festivales internacionales (IDs verificados en Wikidata)
const FESTIVAL_AWARDS = [
    { key: 'cannes_palma_oro', label: 'Palma de Oro (Cannes)', qid: 'Q179808' },
    { key: 'venecia_leon_oro', label: 'León de Oro (Venecia)', qid: 'Q209459' },
    { key: 'berlin_oso_oro', label: 'Oso de Oro (Berlín)', qid: 'Q154590' },
    { key: 'globo_oro_drama', label: 'Globo de Oro (Drama)', qid: 'Q1011509' },
    { key: 'globo_oro_comedia', label: 'Globo de Oro (Comedia o Musical)', qid: 'Q670282' },
    { key: 'bafta_mejor_pelicula', label: 'BAFTA (Mejor Película)', qid: 'Q139184' },
    { key: 'goya_mejor_pelicula', label: 'Premio Goya (Mejor Película)', qid: 'Q1467554' },
    { key: 'ariel_mejor_pelicula', label: 'Premio Ariel (Mejor Película)', qid: 'Q2108656' }
];

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const isValidImdb = (id) => /^tt\d{5,10}$/.test(id);
const toDecade = (year) => {
    const num = Number(year);
    if (!Number.isFinite(num) || num < 1900) return null;
    return `${Math.floor(num / 10) * 10}s`;
};
const extractYear = (timeStr) => {
    if (!timeStr) return null;
    const m = String(timeStr).match(/\+?(\d{4})-/);
    if (!m) return null;
    const y = Number(m[1]);
    return y >= 1900 && y <= 2030 ? y : null;
};
const qidFromUri = (uri) => String(uri || '').split('/').pop();

async function fetchJsonWithRetry(url, headers, attempt = 1) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 20000);
    try {
        const res = await fetch(url, { headers, signal: controller.signal });
        if ((res.status === 429 || res.status >= 500) && attempt < 4) {
            const wait = attempt * 1500;
            console.warn(`  Reintentando tras HTTP ${res.status} en ${wait}ms...`);
            await sleep(wait);
            return fetchJsonWithRetry(url, headers, attempt + 1);
        }
        if (!res.ok) {
            const text = await res.text().catch(() => '');
            throw new Error(`HTTP ${res.status}: ${text.slice(0, 200)}`);
        }
        return await res.json();
    } catch (err) {
        if (attempt < 4 && (err.name === 'AbortError' || err.name === 'TypeError')) {
            const wait = attempt * 1500;
            console.warn(`  Reintentando tras ${err.name} en ${wait}ms...`);
            await sleep(wait);
            return fetchJsonWithRetry(url, headers, attempt + 1);
        }
        throw err;
    } finally {
        clearTimeout(timer);
    }
}

async function runSparql(query) {
    const url = `${SPARQL_ENDPOINT}?format=json&query=${encodeURIComponent(query)}`;
    const data = await fetchJsonWithRetry(url, {
        'User-Agent': USER_AGENT,
        Accept: 'application/sparql-results+json'
    });
    return data.results?.bindings || [];
}

// Consulta mínima y ultrarrápida: solo devuelve los Q-IDs de películas con IMDb
async function fetchAwardQids(award) {
    const query = `
SELECT DISTINCT ?item WHERE {
  ?item wdt:P166 wd:${award.qid} ;
        wdt:P345 ?imdb .
  FILTER(STRSTARTS(?imdb, "tt"))
}`;
    const rows = await runSparql(query);
    return Array.from(
        new Set(rows.map((r) => qidFromUri(r.item?.value)).filter((q) => /^Q\d+$/.test(q)))
    );
}

// Consulta aparte para nominadas recientes a Mejor Película (P1411 + P585)
async function fetchOscarBestPictureNominees(minYear) {
    const query = `
SELECT DISTINCT ?item ?nomDate WHERE {
  ?item p:P1411 ?st .
  ?st ps:P1411 wd:Q102427 ;
      pq:P585 ?nomDate .
  FILTER(YEAR(?nomDate) >= ${minYear})
  ?item wdt:P345 ?imdb .
  FILTER(STRSTARTS(?imdb, "tt"))
}`;
    const rows = await runSparql(query);
    const out = [];
    for (const r of rows) {
        const qid = qidFromUri(r.item?.value);
        const year = extractYear(r.nomDate?.value);
        if (/^Q\d+$/.test(qid) && year) out.push({ qid, awardYear: year });
    }
    return out;
}

// Hidrata en lotes de 50 vía MediaWiki wbgetentities (rápido y sin timeouts)
async function hydrateEntities(qids) {
    const unique = Array.from(new Set(qids.filter((q) => /^Q\d+$/.test(q))));
    const info = new Map();
    const batchSize = 50;

    for (let i = 0; i < unique.length; i += batchSize) {
        const batch = unique.slice(i, i + batchSize);
        const url = `${API_ENDPOINT}?action=wbgetentities&ids=${batch.join('|')}&props=labels|claims&languages=es|en|mul|fr|it|de|ja|ko&format=json`;
        const data = await fetchJsonWithRetry(url, { 'User-Agent': USER_AGENT });
        const entities = data.entities || {};

        for (const [qid, ent] of Object.entries(entities)) {
            if (!ent || ent.missing !== undefined) continue;
            const claims = ent.claims || {};
            const imdb = claims.P345?.[0]?.mainsnak?.datavalue?.value;
            if (!imdb || !isValidImdb(imdb)) continue;

            const labels = ent.labels || {};
            const name = (
                labels.es?.value ||
                labels.en?.value ||
                labels.mul?.value ||
                labels.fr?.value ||
                labels.it?.value ||
                labels.de?.value ||
                labels.ja?.value ||
                labels.ko?.value ||
                ''
            )
                .replace(/\s*\(película[^)]*\)$/i, '')
                .trim();
            if (!name) continue;

            let pubYear = null;
            for (const c of claims.P577 || []) {
                const y = extractYear(c?.mainsnak?.datavalue?.value?.time);
                if (y && (!pubYear || y < pubYear)) pubYear = y;
            }

            // Mapa de awardQid -> año exacto de premiación (qualifier P585 en claim P166)
            const awardYears = {};
            for (const c of claims.P166 || []) {
                const targetQid = c?.mainsnak?.datavalue?.value?.id;
                if (!targetQid) continue;
                const p585 = c?.qualifiers?.P585?.[0]?.datavalue?.value?.time;
                const y = extractYear(p585);
                if (y && (!awardYears[targetQid] || y < awardYears[targetQid])) {
                    awardYears[targetQid] = y;
                }
            }

            info.set(qid, { id: imdb, name, pubYear, awardYears });
        }

        await sleep(80);
    }

    return info;
}

function buildMovieList(qids, award, entityMap) {
    const byId = new Map();
    for (const qid of qids) {
        const meta = entityMap.get(qid);
        if (!meta) continue;
        const awardYear = meta.awardYears[award.qid] || null;
        const yearNum = awardYear || meta.pubYear || null;

        const existing = byId.get(meta.id);
        if (!existing || (awardYear && (!existing._hasAwardYear || awardYear < existing._yearNum))) {
            byId.set(meta.id, {
                id: meta.id,
                name: meta.name,
                award: award.label,
                _yearNum: yearNum,
                _hasAwardYear: Boolean(awardYear)
            });
        }
    }

    return Array.from(byId.values())
        .map(({ _yearNum, _hasAwardYear, ...clean }) => {
            const year = _yearNum ? String(_yearNum) : null;
            const decade = year ? toDecade(year) : null;
            return {
                ...clean,
                ...(year ? { year } : {}),
                ...(decade ? { decade } : {})
            };
        })
        .sort((a, b) => {
            const ya = Number(a.year || 0);
            const yb = Number(b.year || 0);
            if (yb !== ya) return yb - ya;
            return a.name.localeCompare(b.name, 'es');
        });
}

async function main() {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    const currentYear = new Date().getFullYear();
    const minNomineeYear = currentYear - 16;

    const rawOscars = {};
    const rawFestivals = {};
    const allQids = [];

    console.log('1/4 Consultando categorías de los Óscars...');
    for (const award of OSCAR_CATEGORIES) {
        const qids = await fetchAwardQids(award);
        rawOscars[award.label] = qids;
        allQids.push(...qids);
        console.log(`  - ${award.label}: ${qids.length} películas`);
        await sleep(100);
    }

    console.log('\n2/4 Consultando premios y festivales...');
    for (const award of FESTIVAL_AWARDS) {
        const qids = await fetchAwardQids(award);
        rawFestivals[award.label] = qids;
        allQids.push(...qids);
        console.log(`  - ${award.label}: ${qids.length} películas`);
        await sleep(100);
    }

    console.log('\n3/4 Consultando nominadas recientes a Mejor Película...');
    const rawNominees = await fetchOscarBestPictureNominees(minNomineeYear);
    rawNominees.forEach((x) => allQids.push(x.qid));
    console.log(`  - Nominadas (>= ${minNomineeYear}): ${rawNominees.length} registros`);

    console.log(`\n4/4 Hidratando títulos, IMDb IDs y años (${new Set(allQids).size} películas únicas)...`);
    const entityMap = await hydrateEntities(allQids);
    console.log(`  - Hidratadas correctamente: ${entityMap.size}`);

    const oscarsCategorias = {};
    for (const award of OSCAR_CATEGORIES) {
        oscarsCategorias[award.label] = buildMovieList(rawOscars[award.label], award, entityMap);
    }

    const premiosFestivales = {};
    for (const award of FESTIVAL_AWARDS) {
        premiosFestivales[award.label] = buildMovieList(rawFestivals[award.label], award, entityMap);
    }

    const nomByKey = new Map();
    for (const entry of rawNominees) {
        const meta = entityMap.get(entry.qid);
        if (!meta) continue;
        const year = String(entry.awardYear);
        const key = `${meta.id}:${year}`;
        if (!nomByKey.has(key)) {
            nomByKey.set(key, {
                id: meta.id,
                name: meta.name,
                year,
                decade: toDecade(year),
                award: 'Óscar: Mejor Película (Nominada)'
            });
        }
    }
    const oscarsNominados = Array.from(nomByKey.values()).sort((a, b) => {
        if (b.year !== a.year) return Number(b.year) - Number(a.year);
        return a.name.localeCompare(b.name, 'es');
    });

    fs.writeFileSync(
        path.join(DATA_DIR, 'oscars_categorias.json'),
        JSON.stringify(oscarsCategorias, null, 2) + '\n',
        'utf8'
    );
    fs.writeFileSync(
        path.join(DATA_DIR, 'premios_festivales.json'),
        JSON.stringify(premiosFestivales, null, 2) + '\n',
        'utf8'
    );
    fs.writeFileSync(
        path.join(DATA_DIR, 'oscars_nominados.json'),
        JSON.stringify(oscarsNominados, null, 2) + '\n',
        'utf8'
    );

    const uniqueIds = new Set();
    Object.values(oscarsCategorias).flat().forEach((m) => uniqueIds.add(m.id));
    Object.values(premiosFestivales).flat().forEach((m) => uniqueIds.add(m.id));
    oscarsNominados.forEach((m) => uniqueIds.add(m.id));

    const metadata = {
        updatedAt: new Date().toISOString(),
        source: 'Wikidata SPARQL + MediaWiki wbgetentities API',
        uniqueMovies: uniqueIds.size,
        oscarCategories: Object.fromEntries(
            Object.entries(oscarsCategorias).map(([k, v]) => [k, v.length])
        ),
        festivals: Object.fromEntries(
            Object.entries(premiosFestivales).map(([k, v]) => [k, v.length])
        ),
        oscarNominees: oscarsNominados.length
    };

    fs.writeFileSync(
        path.join(DATA_DIR, 'metadata.json'),
        JSON.stringify(metadata, null, 2) + '\n',
        'utf8'
    );

    console.log(`\nListo: ${uniqueIds.size} películas únicas guardadas en data/`);
}

main().catch((err) => {
    console.error('Error descargando datos desde Wikidata:', err);
    process.exit(1);
});
