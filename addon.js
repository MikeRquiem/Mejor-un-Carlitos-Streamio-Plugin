const { addonBuilder, serveHTTP } = require('stremio-addon-sdk');
const { loadCatalogData } = require('./lib/catalogs');

const { manifest, getCatalog } = loadCatalogData();
const builder = new addonBuilder(manifest);

builder.defineCatalogHandler(({ type, id, extra }) => {
    return Promise.resolve(getCatalog(type, id, extra));
});

const port = Number(process.env.PORT) || 7000;
serveHTTP(builder.getInterface(), { port });
