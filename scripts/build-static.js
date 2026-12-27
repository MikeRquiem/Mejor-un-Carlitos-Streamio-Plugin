const fs = require('fs');
const path = require('path');
const { loadCatalogData } = require('../lib/catalogs');

const OUT_DIR = path.join(__dirname, '..', 'docs');

function writeJson(filePath, data) {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, JSON.stringify(data), 'utf8');
}

function escapeHtml(str) {
    return String(str)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
}

function renderIndexHtml(manifest, metadata) {
    const cards = manifest.catalogs
        .map((cat) => {
            const genreExtra = (cat.extra || []).find((e) => e.name === 'genre');
            const options = genreExtra?.options || [];
            const pills = options
                .map((opt) => `<span class="pill">${escapeHtml(opt)}</span>`)
                .join('');
            return `
            <article class="card">
                <h2>${escapeHtml(cat.name)}</h2>
                <p class="cat-id">ID: <code>${escapeHtml(cat.id)}</code></p>
                <div class="pills">${pills}</div>
            </article>`;
        })
        .join('\n');

    const updated = metadata?.updatedAt
        ? new Date(metadata.updatedAt).toLocaleDateString('es-ES', {
              year: 'numeric',
              month: 'long',
              day: 'numeric'
          })
        : '—';

    return `<!doctype html>
<html lang="es">
<head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>${escapeHtml(manifest.name)}</title>
    <style>
        :root {
            color-scheme: dark;
            --bg: #0c0f16;
            --card: #151b26;
            --border: #253044;
            --text: #e8edf5;
            --muted: #9aa7bd;
            --accent: #f5b942;
            --accent-hover: #ffc95c;
        }
        * { box-sizing: border-box; }
        body {
            margin: 0;
            font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
            background: radial-gradient(circle at top, #182133 0%, var(--bg) 55%);
            color: var(--text);
            min-height: 100vh;
            padding: 40px 20px 64px;
        }
        .wrap { max-width: 920px; margin: 0 auto; }
        header { text-align: center; margin-bottom: 32px; }
        .badge {
            display: inline-block;
            padding: 4px 12px;
            border-radius: 999px;
            background: rgba(245, 185, 66, 0.14);
            color: var(--accent);
            font-size: 13px;
            font-weight: 600;
            margin-bottom: 12px;
        }
        h1 { margin: 0 0 10px; font-size: clamp(1.8rem, 4vw, 2.5rem); }
        .desc { color: var(--muted); max-width: 680px; margin: 0 auto 24px; line-height: 1.55; }
        .actions { display: flex; flex-wrap: wrap; gap: 12px; justify-content: center; margin-bottom: 18px; }
        .btn {
            appearance: none;
            border: 0;
            border-radius: 10px;
            padding: 12px 22px;
            font-size: 15px;
            font-weight: 600;
            cursor: pointer;
            text-decoration: none;
            transition: transform 0.12s ease, background 0.15s ease;
        }
        .btn:hover { transform: translateY(-1px); }
        .btn-primary { background: var(--accent); color: #161207; }
        .btn-primary:hover { background: var(--accent-hover); }
        .btn-secondary { background: var(--card); color: var(--text); border: 1px solid var(--border); }
        .url-box {
            max-width: 720px;
            margin: 0 auto;
            padding: 10px 14px;
            border-radius: 10px;
            background: #0a0d13;
            border: 1px solid var(--border);
            font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
            font-size: 13px;
            color: var(--muted);
            word-break: break-all;
        }
        .stats {
            display: flex;
            flex-wrap: wrap;
            justify-content: center;
            gap: 20px;
            margin: 24px 0 36px;
            color: var(--muted);
            font-size: 14px;
        }
        .stats strong { color: var(--text); }
        .grid {
            display: grid;
            grid-template-columns: repeat(auto-fit, minmax(260px, 1fr));
            gap: 16px;
        }
        .card {
            background: var(--card);
            border: 1px solid var(--border);
            border-radius: 14px;
            padding: 18px;
        }
        .card h2 { margin: 0 0 6px; font-size: 1.05rem; }
        .cat-id { margin: 0 0 12px; font-size: 12px; color: var(--muted); }
        .pills { display: flex; flex-wrap: wrap; gap: 6px; }
        .pill {
            font-size: 12px;
            padding: 4px 9px;
            border-radius: 999px;
            background: #1f2839;
            border: 1px solid #2b374e;
            color: #d6dfee;
        }
        footer {
            text-align: center;
            color: var(--muted);
            font-size: 13px;
            margin-top: 40px;
        }
    </style>
</head>
<body>
    <main class="wrap">
        <header>
            <div class="badge">Addon de Stremio · v${escapeHtml(manifest.version)}</div>
            <h1>${escapeHtml(manifest.name)}</h1>
            <p class="desc">${escapeHtml(manifest.description)}</p>
            <div class="actions">
                <a id="installBtn" class="btn btn-primary" href="manifest.json">Instalar en Stremio</a>
                <button id="copyBtn" class="btn btn-secondary" type="button">Copiar URL del manifest</button>
            </div>
            <div id="manifestUrl" class="url-box">manifest.json</div>
        </header>

        <section class="stats">
            <span><strong>${manifest.catalogs.length}</strong> catálogos</span>
            <span><strong>${metadata?.uniqueMovies || 0}</strong> películas únicas</span>
            <span>Actualizado: <strong>${escapeHtml(updated)}</strong></span>
        </section>

        <section class="grid">
            ${cards}
        </section>

        <footer>
            Los pósters y metadatos se cargan desde MetaHub y Cinemeta usando IDs de IMDb obtenidos desde Wikidata.
        </footer>
    </main>
    <script>
        const manifestUrl = new URL('manifest.json', window.location.href).href;
        const stremioUrl = manifestUrl.replace(/^https?:\\/\\//, 'stremio://');
        document.getElementById('manifestUrl').textContent = manifestUrl;
        document.getElementById('installBtn').href = stremioUrl;
        document.getElementById('copyBtn').addEventListener('click', async () => {
            const btn = document.getElementById('copyBtn');
            try {
                await navigator.clipboard.writeText(manifestUrl);
                btn.textContent = 'URL copiada';
                setTimeout(() => { btn.textContent = 'Copiar URL del manifest'; }, 1800);
            } catch {
                prompt('Copia la URL del manifest:', manifestUrl);
            }
        });
    </script>
</body>
</html>
`;
}

function main() {
    const { manifest, getCatalog, metadata } = loadCatalogData();

    fs.rmSync(OUT_DIR, { recursive: true, force: true });
    fs.mkdirSync(OUT_DIR, { recursive: true });

    // Desactivar Jekyll en GitHub Pages para servir rutas y caracteres UTF-8 sin alteraciones
    fs.writeFileSync(path.join(OUT_DIR, '.nojekyll'), '', 'utf8');

    // Manifiesto
    writeJson(path.join(OUT_DIR, 'manifest.json'), manifest);

    let fileCount = 1;

    // Catálogos estáticos (sin filtro + por cada opción de genre)
    for (const cat of manifest.catalogs) {
        const baseCatalog = getCatalog(cat.type, cat.id);
        writeJson(path.join(OUT_DIR, 'catalog', cat.type, `${cat.id}.json`), baseCatalog);
        fileCount += 1;

        const genreExtra = (cat.extra || []).find((e) => e.name === 'genre');
        for (const opt of genreExtra?.options || []) {
            const filtered = getCatalog(cat.type, cat.id, { genre: opt });
            writeJson(
                path.join(OUT_DIR, 'catalog', cat.type, cat.id, `genre=${opt}.json`),
                filtered
            );
            fileCount += 1;
        }
    }

    // Página de instalación
    fs.writeFileSync(
        path.join(OUT_DIR, 'index.html'),
        renderIndexHtml(manifest, metadata),
        'utf8'
    );

    console.log(`Build estático listo en docs/: ${fileCount} archivos JSON + index.html`);
}

main();
