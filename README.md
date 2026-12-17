# Folio

A book reader for Android tablets with an organized library, highlights and bookmarks, and page-flip animations.

- **Try it in the browser:** https://scottf10.github.io/folio-reader/
- **Install on Android:** download `folio.apk` from the [latest release](https://github.com/scottf10/folio-reader/releases/tag/latest).

## Supported files

- **EPUB:** reflowable books, with your choice of font, size and theme.
- **PDF:** shown page by page, with selectable text for highlights and notes. Password-protected PDFs open after you type the password.

Folio can't open books locked with store DRM (Adobe, Apple Books, Kindle, Readium LCP). It tells you when a book is locked. Books whose only encryption is the standard font scrambling open normally.

Built with React, Vite, Capacitor and PDF.js. GitHub Actions builds the browser preview and the APK on every push to `main`.

## Local development

```bash
npm install
npm run dev
```

## Sample books

`public/samples/` holds two books from the [IDPF EPUB 3 samples](https://github.com/IDPF/epub3-samples): *Moby-Dick* by Herman Melville and *Children's Literature* by Charles Madison Curry and Erle Elsworth Clippinger, both shared under [CC BY-SA 3.0](https://creativecommons.org/licenses/by-sa/3.0/).
