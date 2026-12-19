# Folio

A book reader for Android tablets with an organized library, highlights and bookmarks, and page-flip animations.

- **Try it in the browser:** https://scottf10.github.io/folio-reader/
- **Install on Android:** download `folio.apk` from the [latest release](https://github.com/scottf10/folio-reader/releases/tag/latest).

## Supported files

- **EPUB:** reflowable books, with your choice of font, size and theme.
- **PDF:** shown page by page, with selectable text for highlights and notes. Password-protected PDFs open after you type the password.

Folio can't open books locked with store DRM (Adobe, Apple Books, Kindle, Readium LCP). It tells you when a book is locked. Books whose only encryption is the standard font scrambling open normally.

Built with React, Vite, Capacitor and PDF.js. GitHub Actions tests every push to `main`, and publishes the browser preview and the APK only when the tests pass.

## Your data

Everything stays on your device: books, places, highlights, audio. Nothing is uploaded unless you turn on an online voice or AI translation, and then only the text being read or translated goes to Google, using your own API key.

- **Backup:** Storage & Downloads → Back Up Now saves the library as one ordinary `.zip` file: a `folio-backup.json` with places, highlights, collections and settings, your highlights as Markdown, and (if you choose) the book and audiobook files themselves. Any zip tool opens it. Restoring merges with what's on the device and never deletes. API keys are never put in a backup.
- **Books can't run code or track you:** scripts, event handlers, forms and frames in a book are removed, and pictures from the internet aren't loaded.
- **In the browser,** Folio asks the browser to keep its data. Storage & Downloads says whether it agreed; Safari on iPhone can clear a site's data after 7 days without a visit, so keep a backup there.

## Local development

```bash
npm install
npm run dev
```

## Tests

```bash
npm run build
npm test
```

`npm run test:unit` checks the zip writer and word timing (`tests/unit`, Node's test runner). `npm run test:e2e` drives the built app in Chromium with Playwright (`tests/e2e`): backup and restore, upgrading old libraries, a hostile EPUB, Read Aloud, page turns, the bookshelf and audiobooks. Online voices are faked, so tests never spend anything. Test books are made on the fly (`tests/fixtures`).

## Sample books

`public/samples/` holds two books from the [IDPF EPUB 3 samples](https://github.com/IDPF/epub3-samples): *Moby-Dick* by Herman Melville and *Children's Literature* by Charles Madison Curry and Erle Elsworth Clippinger, both shared under [CC BY-SA 3.0](https://creativecommons.org/licenses/by-sa/3.0/).
