# Third-party components

Markdown Interact's original code is licensed under MIT. Third-party code and
assets retain their own copyrights, licenses and notices. The MIT license does
not replace those terms.

## Runtime

- Crossnote 0.9.31: University of Illinois/NCSA Open Source License.
  Copyright (c) 2017–2023 Yiyi Wang. https://github.com/shd101wyy/crossnote
- PlantUML 1.2026.6: GPL-3.0-or-later. https://github.com/plantuml/plantuml
  The unmodified Maven artifact is invoked as a separate Java process. Its
  embedded libraries and fonts retain their respective licenses. Their original
  license files remain in the PlantUML JAR.
- Mermaid 12.4.0: MIT. https://github.com/mermaid-js/mermaid
- Official Mermaid ZenUML extension 1.0.1 and ZenUML core 3.49.2: MIT.
  https://github.com/mermaid-js/mermaid-zenuml and https://github.com/zenuml/core
- The npm dependency tree includes `@prinsss/dvi2html` 0.0.1 (GPL-3.0),
  `markdown-it-html5-embed` 1.0.0 (MPL-2.0) and other packages under their stated
  licenses. The generated notice lists the dependency tree and includes license,
  copyright and NOTICE texts. Some unused packages are excluded from the runtime.

In the installed plugin JAR:

- `META-INF/THIRD_PARTY_NOTICES.md`: generated npm notices.
- `markdown-interact/MERMAID_LICENSE` and `markdown-interact/MERMAID_THIRD_PARTY_NOTICES`: Mermaid notices.
- `markdown-interact/MERMAID_ZENUML_LICENSE` and `markdown-interact/ZENUML_LICENSE`: ZenUML licenses.
- `META-INF/third-party-sources/`: pinned upstream source archives, including
  PlantUML and dvi2html with their build scripts, and sources of PlantUML's
  embedded libraries. `runtime/third-party-sources.json` records their immutable
  download locations and checksums. Original npm files remain available in the
  bundled runtime; source maps and type declarations are excluded from it.

No third-party authors endorse this plugin. Rendering output may carry further
attribution from the document or selected diagram resources.

## Adapted PlantUML field mapping

The field mapping in `src/main/resources/markdown-interact/plantuml-text.cjs` is adapted
from `obsidian-diagram-ink` 0.3.2, `src/text-mapping.ts` and `src/svg-text.ts`.
The complete original MIT notice remains in that file:

Copyright (c) 2026 Crossnote Preview contributors

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
