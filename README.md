# JSON UI Obfuscator

Obfuscator and minifier for Minecraft Bedrock JSON UI resource packs.
Runs entirely in the browser (no uploads) with an optional Node.js API.

## Browser

Open `index.html` (or use the GitHub Pages deployment):

- Load JSON UI files or a resource pack folder.
- Choose elements to include/exclude.
- Obfuscate control names and download the generated `.zip`.

## Files

- `index.html` — browser UI entry point
- `style.css` — browser styles
- `app.js` — browser logic / self-contained obfuscator
- `core.js` — shared core parser and obfuscator logic
- `obfucator.js` — Node.js API (`obfuscate`, `obfuscateSync`, `listElements`, `listElementsSync`, `parseJsonc`)

## Node.js API

```js
import { obfuscate, obfuscateSync } from "./obfucator.js";

const result = await obfuscate({
  input: { dir: "path/to/resource_pack" },
  output: { dir: "path/to/output" }
});
```
