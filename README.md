# AI Weekly

A static weekly edition on Sites. From this directory run `node build.mjs`, then `node check.mjs`. The build renders the 24 edited stories and one page per archived source. It also writes `robots.txt` and `sitemap.xml` for the public pages, and packages the same catalog for local browser search. Serve the `dist` directory over HTTP to preview.

Catalog inputs are in `catalog/`. Site CSS, the archive client, and credited media are in `web/`. Primary source URLs are kept in the catalog so citations can be corrected without changing templates.
