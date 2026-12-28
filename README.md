# Mejor un Carlitos

Addon de Stremio que organiza películas premiadas (Óscars, décadas y festivales) usando sus IDs de IMDb (para que **Cinemeta** cargue automáticamente sinopsis, reparto, calificaciones y tráilers, y **MetaHub** muestre los pósters).

## Catálogos incluidos

1. **Óscars: Por Categoría** (`oscars_categorias`)
   - Mejor Película, Mejor Dirección, Mejor Película Internacional, Mejor Película Animada, Mejor Guion Original, Mejor Guion Adaptado, Mejor Fotografía, Mejor Documental, Mejor Banda Sonora y Mejores Efectos Visuales.
2. **Óscars: Mejor Película (Décadas)** (`oscars_decadas`)
   - Filtrado por década (`2020s`, `2010s`, `2000s`, ..., `1920s`).
3. **Óscars: Nominadas (Mejor Película)** (`oscars_nominados`)
   - Filtrado por año reciente.
4. **Premios y Festivales** (`premios_festivales`)
   - Palma de Oro (Cannes), León de Oro (Venecia), Oso de Oro (Berlín), Globo de Oro (Drama), Globo de Oro (Comedia o Musical), BAFTA (Mejor Película), Premio Goya (Mejor Película) y Premio Ariel (Mejor Película).
5. **Todos los Premios (Décadas)** (`premios_decadas`)
   - Todas las películas ganadoras (Óscars + festivales) agrupadas por década.

## Estructura del proyecto

- `addon.js`: servidor Node.js usando `stremio-addon-sdk` (para pruebas locales o Render/Railway).
- `lib/catalogs.js`: lógica compartida del manifiesto y filtrado de catálogos.
- `data/`: datos reales obtenidos de Wikidata SPARQL (`oscars_categorias.json`, `premios_festivales.json`, `oscars_nominados.json`, `metadata.json`).
- `scripts/fetch-wikidata.js`: descarga y actualiza los catálogos desde Wikidata.
- `scripts/build-static.js`: genera la versión estática lista para **GitHub Pages** en `docs/`.
- `docs/`: archivos estáticos (`manifest.json`, `catalog/...`, `index.html`, `.nojekyll`).
- `.github/workflows/update-and-deploy.yml`: workflow de GitHub Actions para desplegar en GitHub Pages y actualizar datos cada mes.

## Probar en local

```bash
npm install
npm start
```

Abre Stremio → **Addons** → pega:

```text
http://127.0.0.1:7000/manifest.json
```

## Subir a GitHub y publicarlo gratis (HTTPS con GitHub Pages)

Publicar con GitHub Pages te da una URL `https://` permanente que funciona en **Stremio Escritorio, Web, TV y celular**, sin dejar tu computadora encendida.

1. Crea un repositorio público en GitHub (por ejemplo `stremio-premios-addon`).
2. Inicializa Git y sube el proyecto desde esta carpeta:

   ```bash
   git init
   git add .
   git commit -m "Addon Stremio Mejor un Carlitos"
   git branch -M main
   git remote add origin https://github.com/MikeRquiem/Mejor-un-Carlitos-Streamio-Plugin.git
   git push -u origin main
   ```

3. En GitHub, ve a **Settings → Pages → Build and deployment → Source** y elige **GitHub Actions** (ya viene incluido `.github/workflows/update-and-deploy.yml`).
   - Alternativa sin Actions: elige **Deploy from a branch**, rama `main` y carpeta `/docs`.
4. Cuando termine el despliegue, abre tu página:

   ```text
   https://mikerquiem.github.io/Mejor-un-Carlitos-Streamio-Plugin/
   ```

   y haz clic en **Instalar en Stremio**, o pega directamente:

   ```text
   https://mikerquiem.github.io/Mejor-un-Carlitos-Streamio-Plugin/manifest.json
   ```

> El identificador único del addon está configurado en `lib/catalogs.js` como `org.mikerquiem.mejoruncarlitos` (puedes sobrescribirlo con la variable de entorno `ADDON_ID`).

## Actualizar los datos desde Wikidata

```bash
npm run refresh
```

Este comando ejecuta `scripts/fetch-wikidata.js`, enriquece las vistas previas con `scripts/enrich-meta.js` (sinopsis, calificación, duración, géneros, fondo y logo) y regenera `docs/` con `scripts/build-static.js`.

### Descripciones y géneros en español (opcional con TMDB)

Sin configuración adicional, `npm run enrich` usa **Cinemeta** (en inglés). Si quieres que las sinopsis y géneros de los catálogos salgan en **español** (`es-MX` → respaldo `es-ES` → respaldo Cinemeta), agrega tu clave gratuita de TMDB (v3 API Key o v4 Read Access Token):

- **En GitHub Actions:** ve a **Settings → Secrets and variables → Actions → New repository secret**, créalo como `TMDB_API_KEY` y ejecuta el workflow manualmente (**Actions → Run workflow**).
- **En local (PowerShell):** `$env:TMDB_API_KEY="TU_CLAVE"; npm run enrich; npm run build`
