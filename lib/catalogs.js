const fs = require('fs');
const path = require('path');

const DATA_DIR = path.join(__dirname, '..', 'data');

function readJson(filename, fallback) {
    const filePath = path.join(DATA_DIR, filename);
    if (!fs.existsSync(filePath)) return fallback;
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
}

function dedupeById(movies) {
    const seen = new Set();
    const out = [];
    for (const movie of movies) {
        if (!movie || !movie.id || seen.has(movie.id)) continue;
        seen.add(movie.id);
        out.push(movie);
    }
    return out;
}

function sortByYearDesc(movies) {
    return [...movies].sort((a, b) => {
        const ya = Number(a.year || 0);
        const yb = Number(b.year || 0);
        if (yb !== ya) return yb - ya;
        return String(a.name || '').localeCompare(String(b.name || ''), 'es');
    });
}

function collectDecades(movies) {
    const decades = new Set();
    for (const movie of movies) {
        if (movie.decade) decades.add(movie.decade);
    }
    return Array.from(decades).sort((a, b) => parseInt(b, 10) - parseInt(a, 10));
}

function collectYears(movies) {
    const years = new Set();
    for (const movie of movies) {
        if (movie.year) years.add(String(movie.year));
    }
    return Array.from(years).sort((a, b) => Number(b) - Number(a));
}

const cleanTitle = (name) => String(name || '').replace(/\s*\(película[^)]*\)$/i, '').trim();

const toMetaPreview = (movie, metaCache = {}) => {
    const cached = metaCache[movie.id];
    const meta = {
        id: movie.id,
        type: 'movie',
        name: cleanTitle(movie.name),
        poster: `https://images.metahub.space/poster/medium/${movie.id}/img`
    };
    if (movie.year) meta.releaseInfo = String(movie.year);

    if (cached && !cached.notFound) {
        if (cached.background) meta.background = cached.background;
        if (cached.logo) meta.logo = cached.logo;
        if (cached.description) meta.description = cached.description;
        if (cached.imdbRating) meta.imdbRating = String(cached.imdbRating);
        if (cached.runtime) meta.runtime = cached.runtime;
        if (Array.isArray(cached.genres) && cached.genres.length > 0) {
            meta.genres = cached.genres;
        }
    }

    return meta;
};

function loadCatalogData() {
    const oscarsCategorias = readJson('oscars_categorias.json', {});
    const premiosFestivales = readJson('premios_festivales.json', {});
    const oscarsNominados = sortByYearDesc(readJson('oscars_nominados.json', []));
    const metadata = readJson('metadata.json', { updatedAt: null, uniqueMovies: 0 });
    const metaCache = readJson('meta_cache.json', {});

    const oscarsCategoryOptions = Object.keys(oscarsCategorias).filter(
        (k) => Array.isArray(oscarsCategorias[k]) && oscarsCategorias[k].length > 0
    );
    const festivalOptions = Object.keys(premiosFestivales).filter(
        (k) => Array.isArray(premiosFestivales[k]) && premiosFestivales[k].length > 0
    );

    const oscarsBestPicture = sortByYearDesc(
        dedupeById(oscarsCategorias['Mejor Película'] || [])
    );
    const oscarsDecades = collectDecades(oscarsBestPicture);

    const allOscars = sortByYearDesc(
        dedupeById(Object.values(oscarsCategorias).flat())
    );
    const allFestivals = sortByYearDesc(
        dedupeById(Object.values(premiosFestivales).flat())
    );
    const allWinners = sortByYearDesc(
        dedupeById([...allOscars, ...allFestivals])
    );
    const allDecades = collectDecades(allWinners);
    const nomineeYears = collectYears(oscarsNominados);

    const manifest = {
        id: process.env.ADDON_ID || 'org.mikerquiem.mejoruncarlitos',
        version: '2.1.0',
        name: 'Mejor un Carlitos',
        description:
            'Catálogos de los Premios Óscar por categoría, Mejor Película por década, nominadas recientes y premios internacionales (Cannes, Venecia, Berlín, Globos de Oro, BAFTA, Goya y Ariel).',
        resources: ['catalog'],
        types: ['movie'],
        idPrefixes: ['tt'],
        catalogs: [
            {
                type: 'movie',
                id: 'oscars_categorias',
                name: 'Óscars: Por Categoría',
                extra: [
                    {
                        name: 'genre',
                        isRequired: false,
                        options: oscarsCategoryOptions
                    }
                ]
            },
            {
                type: 'movie',
                id: 'oscars_decadas',
                name: 'Óscars: Mejor Película (Décadas)',
                extra: [
                    {
                        name: 'genre',
                        isRequired: false,
                        options: oscarsDecades
                    }
                ]
            },
            {
                type: 'movie',
                id: 'oscars_nominados',
                name: 'Óscars: Nominadas (Mejor Película)',
                extra: [
                    {
                        name: 'genre',
                        isRequired: false,
                        options: nomineeYears
                    }
                ]
            },
            {
                type: 'movie',
                id: 'premios_festivales',
                name: 'Premios y Festivales',
                extra: [
                    {
                        name: 'genre',
                        isRequired: false,
                        options: festivalOptions
                    }
                ]
            },
            {
                type: 'movie',
                id: 'premios_decadas',
                name: 'Todos los Premios (Décadas)',
                extra: [
                    {
                        name: 'genre',
                        isRequired: false,
                        options: allDecades
                    }
                ]
            }
        ]
    };

    function getCatalog(type, id, extra = {}) {
        if (type !== 'movie') return { metas: [] };
        const genre = extra && extra.genre ? String(extra.genre) : null;
        let list = [];

        switch (id) {
            case 'oscars_categorias':
                list = genre
                    ? sortByYearDesc(dedupeById(oscarsCategorias[genre] || []))
                    : allOscars;
                break;

            case 'oscars_decadas':
                list = genre
                    ? oscarsBestPicture.filter((m) => m.decade === genre)
                    : oscarsBestPicture;
                break;

            case 'oscars_nominados':
                list = genre
                    ? sortByYearDesc(dedupeById(oscarsNominados.filter((m) => String(m.year) === genre)))
                    : sortByYearDesc(dedupeById(oscarsNominados));
                break;

            case 'premios_festivales':
                list = genre
                    ? sortByYearDesc(dedupeById(premiosFestivales[genre] || []))
                    : allFestivals;
                break;

            case 'premios_decadas':
                list = genre
                    ? allWinners.filter((m) => m.decade === genre)
                    : allWinners;
                break;

            default:
                list = [];
        }

        return { metas: list.map((movie) => toMetaPreview(movie, metaCache)) };
    }

    return { manifest, getCatalog, metadata, allWinners };
}

module.exports = { loadCatalogData };
