/*!
 * JSON UI Obfuscator untuk Minecraft Bedrock (versi browser)
 * Tanpa dependensi. Bagian 1-5 adalah logika inti murni (bisa diuji di Node),
 * bagian 6 adalah antarmuka yang hanya aktif bila ada `document`.
 */
(function () {
  "use strict";

  const encoder = new TextEncoder();
  const byteLength = (text) => encoder.encode(text).length;

  /* ================================================================== */
  /* 1. Parser JSONC (komentar // dan /* *\/ serta trailing comma)       */
  /* ================================================================== */

  function stripJsonc(source) {
    const out = [];
    const length = source.length;
    let lastSignificant = -1;
    let i = 0;

    const push = (chunk, significant = true) => {
      out.push(chunk);
      if (significant) lastSignificant = out.length - 1;
    };

    while (i < length) {
      const ch = source[i];

      if (ch === '"') {
        let j = i + 1;
        while (j < length && source[j] !== '"') j += source[j] === "\\" ? 2 : 1;
        push(source.slice(i, j + 1));
        i = j + 1;
        continue;
      }

      if (ch === "/" && source[i + 1] === "/") {
        while (i < length && source[i] !== "\n") i++;
        continue;
      }

      if (ch === "/" && source[i + 1] === "*") {
        const end = source.indexOf("*/", i + 2);
        i = end === -1 ? length : end + 2;
        continue;
      }

      if ((ch === "}" || ch === "]") && out[lastSignificant] === ",") {
        out[lastSignificant] = "";
      }

      push(ch, !/\s/.test(ch));
      i++;
    }

    return out.join("");
  }

  const parseJsonc = (source) => JSON.parse(stripJsonc(source.replace(/^﻿/, "")));

  /* ================================================================== */
  /* 2. Opsi & penamaan                                                  */
  /* ================================================================== */

  /** Namespace bawaan game: definisinya hanya diacak bila cocok `renamePatterns`. */
  const VANILLA_NAMESPACES = ["hud", "chat", "pause", "start", "play", "settings", "inventory", "crafting", "server_form", "long_form", "death", "progress", "world_loading", "persona", "common", "common_buttons", "common_dialogs", "common_tabs", "common_toggles", "common_store", "ui_template_buttons", "ui_template_tabs", "ui_template_dialogs"];

  /** Nama binding milik engine; tidak pernah diacak walau cocok pola. Daftar ini tidak lengkap. */
  const BUILTIN_BINDINGS = new Set(["#visible", "#enabled", "#text", "#texture", "#color", "#alpha", "#layer", "#ignored", "#uv", "#size_binding_x", "#size_binding_y", "#clip_ratio", "#item_id_aux", "#hover_text", "#title_text", "#form_text", "#form_button_text", "#form_button_texture", "#collection_index", "#toggle_state"]);

  const ALPHABET = "0123456789abcdefghijklmnopqrstuvwxyz";

  const toList = (value) => (Array.isArray(value) ? value : String(value ?? "").split(/[\n,]+/)).map((item) => String(item).trim()).filter(Boolean);

  const setToArray = (value) => (value instanceof Set ? [...value] : value);

  function randomSeed() {
    const bytes = crypto.getRandomValues(new Uint8Array(8));
    return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
  }

  function compilePatterns(patterns) {
    return patterns.map((pattern) => {
      try {
        return new RegExp(pattern);
      } catch (error) {
        throw new Error(`Pola regex tidak valid "${pattern}": ${error.message}`);
      }
    });
  }

  function normalizeOptions(raw = {}) {
    const namePrefix = String(raw.namePrefix ?? "o").trim() || "o";
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(namePrefix)) {
      throw new Error("Awalan nama harus diawali huruf atau underscore dan hanya berisi huruf, angka, atau underscore.");
    }

    const length = Math.trunc(Number(raw.nameLength ?? 8));
    if (!Number.isFinite(length) || length < 4 || length > 32) {
      throw new Error("Panjang nama harus antara 4 dan 32.");
    }

    const chainDepth = Math.trunc(Number(raw.chainDepth ?? 1));
    if (!Number.isFinite(chainDepth) || chainDepth < 1 || chainDepth > 5) {
      throw new Error("Jumlah variabel dummy harus antara 1 dan 5.");
    }

    const commentDensity = Math.trunc(Number(raw.commentDensity ?? 100));
    if (!Number.isFinite(commentDensity) || commentDensity < 1 || commentDensity > 100) {
      throw new Error("Kepadatan komentar harus antara 1 dan 100.");
    }

    const chunk = Boolean(raw.chunk);
    const chunkSize = Math.trunc(Number(raw.chunkSize ?? 5));
    if (chunk && (!Number.isFinite(chunkSize) || chunkSize < 1 || chunkSize > 100)) {
      throw new Error("Jumlah elemen per file chunk harus antara 1 dan 100.");
    }

    const chunkDepth = Math.trunc(Number(raw.chunkDepth ?? 2));
    if (chunk && (!Number.isFinite(chunkDepth) || chunkDepth < 0 || chunkDepth > MAX_CHUNK_DEPTH)) {
      throw new Error(`Kedalaman folder acak harus antara 0 dan ${MAX_CHUNK_DEPTH}.`);
    }

    return {
      seed: String(raw.seed ?? "").trim() || randomSeed(),
      namePrefix,
      nameLength: length,
      protectedNamespaces: new Set([...VANILLA_NAMESPACES, ...toList(raw.protectedNamespaces)]),
      protectedNames: new Set(toList(raw.protectedNames)),
      /**
       * Elemen yang dikecualikan lewat daftar klik, berbentuk `namespace.nama`. Bila ada, daftar ini
       * menentukan sepenuhnya (termasuk elemen di namespace bawaan). `null` = aturan bawaan: elemen di
       * namespace bawaan dikecualikan kecuali cocok `renamePatterns`.
       */
      excludedElements: raw.excludedElements == null ? null : new Set(toList(setToArray(raw.excludedElements))),
      patterns: compilePatterns(toList(raw.renamePatterns ?? "^custom_")),
      chunk,
      chunkFolders: normalizeChunkFolders(raw.chunkFolders, chunk),
      chunkDepth,
      chunkSize,
      unicodeEscape: Boolean(raw.unicodeEscape),
      dummyVariables: Boolean(raw.dummyVariables),
      chainDepth,
      protectedVariables: new Set(toList(raw.protectedVariables).map((name) => (name.startsWith("$") ? name : `$${name}`))),
      renameBindings: Boolean(raw.renameBindings),
      bindingPatterns: compilePatterns(toList(raw.bindingPatterns ?? "^#custom_")),
      insertComments: Boolean(raw.insertComments),
      commentTexts: toCommentTexts(raw.commentTexts ?? "obfuscated"),
      commentDensity
    };
  }

  /** Satu teks per baris; penutup komentar di dalam teks dinetralkan. Teks kosong = komentar kosong. */
  function toCommentTexts(value) {
    const lines = (Array.isArray(value) ? value : String(value).split(/\r?\n/)).map((line) => String(line).replace(/\*\//g, "* /").trim()).filter(Boolean);
    return lines.length ? lines : [""];
  }

  /** Nama folder akar chunk: boleh diawali satu titik (`.nperma`), lalu huruf, angka, `_` atau `-`. */
  const CHUNK_FOLDER = /^\.?[A-Za-z0-9_-]{1,40}$/;
  const MAX_CHUNK_FOLDERS = 50;
  const MAX_CHUNK_DEPTH = 4;

  /** Nama folder chunk: satu per baris. Tidak valid atau kosong = galat; duplikat (tanpa beda huruf) digabung. */
  function normalizeChunkFolders(value, enabled) {
    if (!enabled) return [];
    const names = toList(value);
    if (!names.length) throw new Error("Chunk butuh minimal satu nama folder.");

    const seen = new Set();
    const folders = [];
    for (const name of names) {
      if (!CHUNK_FOLDER.test(name)) {
        throw new Error(`Nama folder chunk "${name}" tidak valid. Boleh diawali satu titik (mis. .nperma), lalu huruf, angka, "_" atau "-" (maks. 40 karakter).`);
      }
      if (seen.has(name.toLowerCase())) continue;
      seen.add(name.toLowerCase());
      folders.push(name);
    }
    if (folders.length > MAX_CHUNK_FOLDERS) throw new Error(`Folder chunk paling banyak ${MAX_CHUNK_FOLDERS}.`);
    return folders;
  }

  /* PRNG deterministik: xmur3 (hash string -> uint32) + mulberry32 */

  function xmur3(text) {
    let h = 1779033703 ^ text.length;
    for (let i = 0; i < text.length; i++) {
      h = Math.imul(h ^ text.charCodeAt(i), 3432918353);
      h = (h << 13) | (h >>> 19);
    }
    h = Math.imul(h ^ (h >>> 16), 2246822507);
    h = Math.imul(h ^ (h >>> 13), 3266489909);
    return (h ^ (h >>> 16)) >>> 0;
  }

  function mulberry32(seed) {
    let a = seed | 0;
    return () => {
      a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  /** Nama deterministik dari seed + id unik; tabrakan diselesaikan dengan percobaan ulang. */
  function generateName(uniqueId, options, used) {
    for (let attempt = 0; ; attempt++) {
      const random = mulberry32(xmur3(`${options.seed}:${uniqueId}:${attempt}`));
      let name = options.namePrefix;
      for (let i = 0; i < options.nameLength; i++) {
        name += ALPHABET[Math.floor(random() * ALPHABET.length)];
      }
      if (!used.has(name)) {
        used.add(name);
        return name;
      }
    }
  }

  /* ================================================================== */
  /* 3. Analisis paket (variabel & binding)                              */
  /* ================================================================== */

  const VARIABLE_TOKEN = /\$[A-Za-z_]\w*/g;
  const BINDING_TOKEN = /#[A-Za-z_]\w*/g;
  const BINDING_REPLACE = /#[A-Za-z_]\w*(?![\w$])/g;
  const PURE_BINDING = /^#[A-Za-z_]\w*$/;

  /** Nama variabel tanpa bagian default: `$x|default` -> `$x`. */
  const variableName = (key) => key.split("|")[0];

  /** Telusuri pohon JSON: `property(key, value)` tiap properti, `string(text)` tiap nilai string. */
  function scan(node, hooks) {
    if (typeof node === "string") {
      hooks.string?.(node);
    } else if (Array.isArray(node)) {
      for (const item of node) scan(item, hooks);
    } else if (node !== null && typeof node === "object") {
      for (const [key, value] of Object.entries(node)) {
        hooks.property?.(key, value);
        scan(value, hooks);
      }
    }
  }

  /**
   * Satu kali telusur untuk semua kebutuhan:
   * - referencedVariables : variabel yang dipakai sebagai nilai (`$x`)
   * - overrides           : nama binding murni dari `binding_name_override`
   * - blockedBindings     : nama yang tidak aman diacak (target properti engine / bagian dari nama dinamis)
   * - taken               : semua nama yang sudah ada (tanpa sigil), agar nama baru tidak bentrok
   */
  function analyzePack(parsed, options) {
    const analysis = {
      referencedVariables: new Set(),
      overrides: new Set(),
      blockedBindings: new Set(),
      taken: new Set()
    };
    if (!options.dummyVariables && !options.renameBindings) return analysis;

    const hooks = {
      property(key, value) {
        if (key.startsWith("$")) analysis.taken.add(variableName(key).slice(1));
        if (typeof value !== "string" || !PURE_BINDING.test(value)) return;
        if (key === "binding_name_override") analysis.overrides.add(value);
        else if (key === "target_property_name") analysis.blockedBindings.add(value);
      },
      string(text) {
        for (const match of text.matchAll(VARIABLE_TOKEN)) {
          analysis.referencedVariables.add(match[0]);
          analysis.taken.add(match[0].slice(1));
        }
        for (const match of text.matchAll(BINDING_TOKEN)) {
          analysis.taken.add(match[0].slice(1));
          if (text[match.index + match[0].length] === "$") analysis.blockedBindings.add(match[0]);
        }
      }
    };

    for (const { data } of parsed) scan(data, hooks);
    return analysis;
  }

  /** Peta `#nama_lama` -> `#nama_baru`, hanya untuk binding kustom yang aman. */
  function buildBindingMap(analysis, options, used) {
    const bindingMap = new Map();
    if (!options.renameBindings) return bindingMap;

    for (const name of analysis.overrides) {
      if (BUILTIN_BINDINGS.has(name) || analysis.blockedBindings.has(name)) continue;
      if (!options.bindingPatterns.some((pattern) => pattern.test(name))) continue;
      bindingMap.set(name, `#${generateName(`binding:${name}`, options, used)}`);
    }
    return bindingMap;
  }

  /* ================================================================== */
  /* 4. Peta nama kontrol & penulisan ulang                              */
  /* ================================================================== */

  /** Nama definisi = bagian kiri tanda '@' pada key top-level. */
  const definitionName = (key) => {
    const at = key.indexOf("@");
    return at === -1 ? key : key.slice(0, at);
  };

  /** Kunci tingkat atas yang merupakan definisi elemen (bukan `namespace` atau `$variabel`). */
  const isElementKey = (key) => key !== "namespace" && !key.startsWith("$");

  /** Nama berisi `/` = mengubah kontrol bersarang milik game (`a/b`): tidak pernah diubah. */
  const isNestedName = (name) => name.includes("/");

  /** Aturan bawaan: elemen di namespace bawaan game dianggap override, kecuali namanya cocok pola. */
  const isVanillaOverride = (namespace, name, options) => options.protectedNamespaces.has(namespace) && !options.patterns.some((pattern) => pattern.test(name));

  /**
   * Diacak namanya dan (bila chunk aktif) dipindah. Bila `excludedElements` diberikan, daftar itu
   * menentukan sepenuhnya, jadi elemen di namespace bawaan pun bisa disertakan.
   */
  function isManaged(namespace, name, options) {
    if (isNestedName(name) || options.protectedNames.has(name)) return false;
    return options.excludedElements ? !options.excludedElements.has(`${namespace}.${name}`) : !isVanillaOverride(namespace, name, options);
  }

  /** Setiap definisi tingkat atas yang unik (`namespace.nama`), dalam urutan file lalu urutan kunci. */
  function* eachElement(documents) {
    const seen = new Set();
    for (const doc of documents) {
      const namespace = doc.data?.namespace;
      if (!isObject(doc.data) || typeof namespace !== "string") continue;

      for (const key of Object.keys(doc.data)) {
        if (!isElementKey(key)) continue;
        const name = definitionName(key);
        const id = `${namespace}.${name}`;
        if (seen.has(id)) continue;
        seen.add(id);
        yield { doc, id, namespace, name, key };
      }
    }
  }

  /** Peta `namespace.nama` -> nama baru untuk semua definisi top-level yang boleh diubah. */
  function buildRenameMap(documents, options, used) {
    const renameMap = new Map();
    for (const { id, namespace, name } of eachElement(documents)) {
      if (isManaged(namespace, name, options)) renameMap.set(id, generateName(id, options, used));
    }
    return renameMap;
  }

  /**
   * Daftar semua elemen (definisi tingkat atas) untuk daftar pilihan pengecualian.
   * File yang tidak valid atau tanpa `namespace` dilewati.
   *  - vanilla : berada di namespace bawaan game
   *  - locked  : namanya berisi `/` sehingga tidak bisa diubah sama sekali
   *  - excluded: pilihan awal. Elemen bawaan dikecualikan kecuali cocok pola, karena biasanya
   *              itu override elemen asli game yang rusak bila namanya diubah.
   * @param {{path: string, text: string}[]} documents
   * @param {{protectedNamespaces?: any, renamePatterns?: any}} rawOptions
   * @returns {{id: string, path: string, namespace: string, name: string, key: string,
   *            vanilla: boolean, locked: boolean, excluded: boolean}[]}
   */
  function listElements(documents, rawOptions = {}) {
    const rules = {
      protectedNamespaces: new Set([...VANILLA_NAMESPACES, ...toList(rawOptions.protectedNamespaces)]),
      patterns: compilePatterns(toList(rawOptions.renamePatterns ?? "^custom_"))
    };

    const parsed = [];
    for (const { path, text } of documents) {
      try {
        parsed.push({ path, data: parseJsonc(text) });
      } catch {
        // File tidak valid: tidak punya elemen untuk ditampilkan.
      }
    }

    return Array.from(eachElement(parsed), ({ doc, id, namespace, name, key }) => {
      const locked = isNestedName(name);
      return {
        id,
        path: doc.path,
        namespace,
        name,
        key,
        vanilla: rules.protectedNamespaces.has(namespace),
        locked,
        excluded: locked || isVanillaOverride(namespace, name, rules)
      };
    });
  }

  const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);

  /** Nilai literal aman dibungkus: angka, boolean, string tanpa `$`, atau array dari itu. */
  function isLiteral(value) {
    const simple = (item) => typeof item === "number" || typeof item === "boolean" || (typeof item === "string" && !item.includes("$"));
    return Array.isArray(value) ? value.every(simple) : simple(value);
  }

  /**
   * @param {object} plan
   * @param {Map<string,string>} plan.renameMap     nama kontrol lama -> baru
   * @param {Map<string,string>} plan.bindingMap    nama binding lama -> baru
   * @param {object|null} plan.variables            rencana rantai variabel dummy (null = nonaktif)
   */
  function createRewriter({ renameMap, bindingMap, variables }) {
    let docId = "";
    let counter = 0;

    /** `ns.nama` atau `nama` (namespace file saat ini) -> bentuk baru bila terdaftar. */
    const resolve = (ref, currentNamespace) => {
      const dot = ref.indexOf(".");
      const namespace = dot === -1 ? currentNamespace : ref.slice(0, dot);
      const name = dot === -1 ? ref : ref.slice(dot + 1);
      const renamed = renameMap.get(`${namespace}.${name}`);
      if (!renamed) return ref;
      return dot === -1 ? renamed : `${namespace}.${renamed}`;
    };

    const rewriteKey = (key, namespace, isDefinition) => {
      const at = key.indexOf("@");
      const name = at === -1 ? key : key.slice(0, at);
      const renamed = (isDefinition && renameMap.get(`${namespace}.${name}`)) || name;
      return at === -1 ? renamed : `${renamed}@${resolve(key.slice(at + 1), namespace)}`;
    };

    const rewriteValue = (value, namespace) => {
      if (typeof value !== "string") return value;
      const text = bindingMap.size ? value.replace(BINDING_REPLACE, (token) => bindingMap.get(token) ?? token) : value;
      if (text.startsWith("@")) return `@${resolve(text.slice(1), namespace)}`;
      return text.includes(".") ? resolve(text, namespace) : text;
    };

    /* ---- variabel dummy ----
     * Engine hanya mencari variabel di kontrol INDUK (ancestor tree), bukan di kontrol yang sama.
     * Karena itu rantai dummy diletakkan di induk-induk kontrol yang mendefinisikan `$x`:
     *   induk terluar  : $d1 = nilai asli
     *   induk berikutnya: $d2 = "$d1"   ...   (rantai paling banyak sebanyak induk yang ada di file)
     *   kontrol sendiri: $x  = "$dN"
     * Variabel yang langsung ada di kontrol tingkat atas tidak punya induk di file, jadi dilewati. */

    /** Memenuhi syarat: dipakai sebagai nilai, tidak dilindungi, dan bernilai literal. */
    const isWrappable = (key, value) => {
      if (!variables || !key.startsWith("$")) return false;
      const name = variableName(key);
      return variables.referenced.has(name) && !variables.protectedNames.has(name) && isLiteral(value);
    };

    /** @param {object[]} ancestors  objek keluaran induk-induk kontrol, dari yang terluar */
    const wrapVariable = (result, ancestors, key, value) => {
      const length = Math.min(variables.depth, ancestors.length);
      let previous = value;
      for (let i = 0; i < length; i++) {
        const name = `$${generateName(`var:${docId}:${counter++}`, variables.options, variables.used)}`;
        ancestors[i][name] = previous;
        previous = name;
      }
      result[key] = previous;
      variables.stats.wrapped++;
      variables.stats.dummies += length;
    };

    /* ---- penelusuran ---- */

    /** Penelusuran umum (bukan kontrol): hanya menulis ulang key dan nilai. */
    const walkValue = (node, namespace) => {
      if (Array.isArray(node)) return node.map((item) => walkValue(item, namespace));
      if (isObject(node)) {
        const result = {};
        for (const [key, value] of Object.entries(node)) {
          result[rewriteKey(key, namespace, false)] = walkValue(value, namespace);
        }
        return result;
      }
      return rewriteValue(node, namespace);
    };

    /** Daftar anak kontrol: [{ "nama@ref": {...kontrol...} }, ...] */
    const walkChildren = (list, namespace, ancestors) =>
      list.map((item) => {
        if (!isObject(item)) return walkValue(item, namespace);
        const result = {};
        for (const [key, value] of Object.entries(item)) {
          result[rewriteKey(key, namespace, false)] = isObject(value) ? walkControl(value, namespace, ancestors) : walkValue(value, namespace);
        }
        return result;
      });

    /** Entri `modifications`: kontrol yang disisipkan punya induk di luar file (tidak dikenal). */
    const walkModifications = (list, namespace) =>
      list.map((entry) => {
        if (!isObject(entry)) return walkValue(entry, namespace);
        const result = {};
        for (const [key, value] of Object.entries(entry)) {
          const insertsControls = key === "value" && entry.array_name === "controls" && Array.isArray(value);
          result[rewriteKey(key, namespace, false)] = insertsControls ? walkChildren(value, namespace, []) : walkValue(value, namespace);
        }
        return result;
      });

    /** @param {object[]} ancestors  objek keluaran induk-induk kontrol ini, dari yang terluar */
    const walkControl = (node, namespace, ancestors) => {
      const result = {};
      const lineage = [...ancestors, result];

      for (const [key, value] of Object.entries(node)) {
        if (key === "controls" && Array.isArray(value)) {
          result[key] = walkChildren(value, namespace, lineage);
          continue;
        }
        if (key === "modifications" && Array.isArray(value)) {
          result[key] = walkModifications(value, namespace);
          continue;
        }

        const newValue = walkValue(value, namespace);
        const newKey = rewriteKey(key, namespace, false);
        if (!isWrappable(key, newValue)) {
          result[newKey] = newValue;
        } else if (ancestors.length === 0) {
          variables.stats.skipped++;
          result[newKey] = newValue;
        } else {
          wrapVariable(result, ancestors, newKey, newValue);
        }
      }

      return result;
    };

    return (data, namespace, documentId = "") => {
      docId = documentId;
      counter = 0;
      if (!isObject(data)) return walkValue(data, namespace);

      // Key tingkat atas adalah definisi kontrol (atau `namespace`).
      const result = {};
      for (const [key, value] of Object.entries(data)) {
        result[rewriteKey(key, namespace, true)] = isObject(value) ? walkControl(value, namespace, []) : walkValue(value, namespace);
      }
      return result;
    };
  }

  /* ================================================================== */
  /* 5. Serializer, titik masuk, dan ZIP                                 */
  /* ================================================================== */

  /** Seperti JSON.stringify, tetapi setiap karakter string (termasuk key) ditulis sebagai \uXXXX. */
  function createUnicodeSerializer() {
    const cache = new Map();

    const escapeString = (text) => {
      let escaped = cache.get(text);
      if (escaped === undefined) {
        escaped = '"';
        for (let i = 0; i < text.length; i++) escaped += `\\u${text.charCodeAt(i).toString(16).padStart(4, "0")}`;
        escaped += '"';
        cache.set(text, escaped);
      }
      return escaped;
    };

    const serialize = (node) => {
      if (typeof node === "string") return escapeString(node);
      if (Array.isArray(node)) return `[${node.map(serialize).join(",")}]`;
      if (node !== null && typeof node === "object") {
        return `{${Object.entries(node)
          .map(([key, value]) => `${escapeString(key)}:${serialize(value)}`)
          .join(",")}}`;
      }
      return JSON.stringify(node);
    };

    return serialize;
  }

  /* Token JSON hasil serialisasi ringkas: string (dengan escape), tanda struktur, atau angka/literal. */
  const JSON_TOKEN = /"(?:[^"\\]|\\.)*"|[{}\[\]:,]|[^\s"{}\[\]:,]+/g;

  /**
   * Sisipkan komentar blok di celah antar token pada JSON ringkas.
   * Celah yang dilewati karena tidak aman di parser bergaya jsoncpp:
   *  - antara nama properti dan tanda titik dua
   *  - di dalam objek atau array kosong
   * @returns {{text: string, count: number}}
   */
  function addComments(text, { commentTexts, commentDensity }, random) {
    const tokens = text.match(JSON_TOKEN) ?? [];
    const chance = commentDensity / 100;
    const parts = tokens.length ? [tokens[0]] : [];
    let count = 0;

    for (let i = 1; i < tokens.length; i++) {
      const previous = tokens[i - 1];
      const next = tokens[i];
      const allowed = next !== ":" && !(previous === "{" && next === "}") && !(previous === "[" && next === "]");
      const label = commentTexts[Math.floor(random() * commentTexts.length)];
      if (allowed && random() < chance) {
        parts.push(label ? `/** ${label} ${Math.random() }*/` : "/** */");
        count++;
      }
      parts.push(next);
    }

    return { text: parts.join(""), count };
  }

  /* ---- chunk: elemen dipecah ke file kecil di ui/<folder>/<acak>/.../<acak>.json ---- */

  const FALLBACK_UI_BASE = "ui/";
  /** Peluang memakai ulang subfolder yang sudah ada (bukan membuat baru) di tiap tingkat. */
  const CHUNK_REUSE_CHANCE = 0.5;

  /** `Pack/ui/sub/x.json` -> `Pack/ui/`; null bila path tidak berada di dalam folder ui/. */
  function uiBaseOf(path) {
    const match = /^(?:.*?\/)?ui\//.exec(path);
    return match ? match[0] : null;
  }

  /** Path relatif terhadap akar pack, seperti yang dipakai `ui_defs`: `Pack/ui/a.json` -> `ui/a.json`. */
  const uiDefsPath = (path, base) => `ui/${base === null ? path : path.slice(base.length)}`;

  /** Fisher-Yates dengan PRNG berbenih, jadi urutannya bisa diulang. */
  function shuffle(list, random) {
    const items = [...list];
    for (let i = items.length - 1; i > 0; i--) {
      const j = Math.floor(random() * (i + 1));
      [items[i], items[j]] = [items[j], items[i]];
    }
    return items;
  }

  /**
   * Memecah elemen yang dikelola (milik pack, tidak dikecualikan) ke file chunk. Namespace file chunk
   * sama dengan file asalnya, jadi referensi `@nama` tanpa namespace tetap valid.
   *
   * Letak file: `<ui>/<folder akar>/<subfolder acak>/.../<nama acak>.json`. Folder akar dipilih
   * bergiliran dari daftar yang diberikan pengguna; tiap tingkat subfolder acak dibuat baru atau
   * memakai ulang yang sudah ada, sehingga terbentuk pohon folder, bukan satu rantai per file.
   */
  function createChunker(options, used, existingPaths) {
    const roots = options.chunkFolders;
    const takenPaths = new Set(existingPaths.map((path) => path.toLowerCase()));
    let cursor = Math.floor(mulberry32(xmur3(`${options.seed}:chunk-start`))() * roots.length);

    const chunkMap = new Map(); // `namespace.nama` -> path file chunk
    const entriesByBase = new Map(); // `Pack/ui/` -> entri baru untuk `ui_defs`
    const removedByBase = new Map(); // `Pack/ui/` -> entri `ui_defs` milik file asal yang dikosongkan
    const trees = new Map(); // `Pack/ui/<akar>` -> { children: Map<nama, simpul> }
    const directories = new Set();
    const stats = { elements: 0, files: 0, emptied: 0, fallbackBase: false };

    const push = (map, base, value) => {
      if (!map.has(base)) map.set(base, []);
      map.get(base).push(value);
    };

    /** Folder akar + subfolder acak sedalam `chunkDepth`, mis. `.nperma/o3k1/o9x2`. */
    function chooseDirectory(base, root, random) {
      const treeKey = `${base}${root}`;
      if (!trees.has(treeKey)) trees.set(treeKey, { children: new Map() });

      let node = trees.get(treeKey);
      const parts = [root];
      for (let level = 0; level < options.chunkDepth; level++) {
        let name;
        if (node.children.size && random() < CHUNK_REUSE_CHANCE) {
          const names = [...node.children.keys()];
          name = names[Math.floor(random() * names.length)];
        } else {
          name = generateName(`chunkdir:${treeKey}/${parts.slice(1).join("/")}:${node.children.size}`, options, used);
          node.children.set(name, { children: new Map() });
        }
        parts.push(name);
        node = node.children.get(name);
      }
      return parts.join("/");
    }

    function newFilePath(base, directory, key) {
      for (let attempt = 0; ; attempt++) {
        const name = generateName(`chunkfile:${base}${directory}:${key}:${attempt}`, options, used);
        const path = `${base}${directory}/${name}.json`;
        if (!takenPaths.has(path.toLowerCase())) {
          takenPaths.add(path.toLowerCase());
          return path;
        }
      }
    }

    /**
     * @returns {{remainder: object, chunks: {path: string, data: object}[], emptied: boolean}}
     *   `emptied` = semua elemen file ini pindah, jadi file asalnya tidak perlu ada lagi.
     */
    function split({ path, data }, fallbackBase) {
      const untouched = { remainder: data, chunks: [], emptied: false };
      const namespace = data?.namespace;
      if (!isObject(data) || typeof namespace !== "string") return untouched;

      const allKeys = Object.keys(data).filter(isElementKey);
      const moved = new Set(allKeys.filter((key) => isManaged(namespace, definitionName(key), options)));
      if (!moved.size) return untouched;

      const ownBase = uiBaseOf(path);
      const base = ownBase ?? fallbackBase;
      if (ownBase === null) stats.fallbackBase = true;

      // Variabel tingkat atas disalin ke tiap file chunk; di file asal hanya dipertahankan
      // bila masih ada elemen yang tinggal di sana.
      const hasKept = allKeys.some((key) => !moved.has(key));
      const sharedKeys = Object.keys(data).filter((key) => key.startsWith("$"));
      const remainder = {};
      for (const [key, value] of Object.entries(data)) {
        if (moved.has(key) || (key.startsWith("$") && !hasKept)) continue;
        remainder[key] = value;
      }

      const random = mulberry32(xmur3(`${options.seed}:chunk:${path}`));
      const shuffled = shuffle([...moved], random);
      const chunks = [];

      for (let i = 0; i < shuffled.length; i += options.chunkSize) {
        const root = roots[cursor++ % roots.length];
        const directory = chooseDirectory(base, root, random);
        const chunkPath = newFilePath(base, directory, `${path}:${i}`);

        const body = { namespace };
        for (const key of sharedKeys) body[key] = data[key];
        for (const key of shuffled.slice(i, i + options.chunkSize)) {
          body[key] = data[key];
          chunkMap.set(`${namespace}.${definitionName(key)}`, chunkPath);
          stats.elements++;
        }

        chunks.push({ path: chunkPath, data: body });
        stats.files++;
        directories.add(`${base}${directory}`);
        push(entriesByBase, base, uiDefsPath(chunkPath, base));
      }

      const emptied = Object.keys(remainder).every((key) => key === "namespace");
      if (emptied) {
        stats.emptied++;
        push(removedByBase, base, uiDefsPath(path, ownBase));
      }
      return { remainder, chunks, emptied };
    }

    return {
      split,
      chunkMap,
      entriesByBase,
      removedByBase,
      stats,
      get directoryCount() {
        return directories.size;
      }
    };
  }

  /**
   * Sesuaikan `ui_defs` di `_ui_defs.json`: tambahkan file chunk dan buang entri file asal yang
   * sudah dikosongkan. Bila `_ui_defs.json` belum ada, dibuat baru berisi file chunk saja.
   * @returns {{updated: number, created: number, skipped: number, dropped: number}}
   */
  function registerUiDefs(sourceOutputs, createdOutputs, entriesByBase, removedByBase) {
    const result = { updated: 0, created: 0, skipped: 0, dropped: 0 };
    const normalize = (entry) =>
      String(entry)
        .replace(/^\.?\/+/, "")
        .toLowerCase();

    for (const [base, entries] of entriesByBase) {
      const target = sourceOutputs.find((output) => output.path === `${base}_ui_defs.json` || (base === FALLBACK_UI_BASE && output.path === "_ui_defs.json"));

      if (!target) {
        createdOutputs.push({ path: `${base}_ui_defs.json`, source: null, origin: "created", data: { ui_defs: entries } });
        result.created++;
      } else if (!isObject(target.data)) {
        result.skipped++;
      } else {
        const removed = new Set((removedByBase.get(base) ?? []).map(normalize));
        const existing = Array.isArray(target.data.ui_defs) ? target.data.ui_defs : [];
        const kept = existing.filter((entry) => !removed.has(normalize(entry)));
        result.dropped += existing.length - kept.length;

        const known = new Set(kept.map(normalize));
        target.data.ui_defs = [...kept, ...entries.filter((entry) => !known.has(normalize(entry)))];
        result.updated++;
      }
    }

    return result;
  }

  /**
   * Titik masuk logika inti.
   * @param {{path: string, text: string}[]} documents
   * @param {object} rawOptions
   */
  function obfuscate(documents, rawOptions = {}) {
    const options = normalizeOptions(rawOptions);

    const parsed = documents.map(({ path, text }) => {
      try {
        return { path, text, data: parseJsonc(text) };
      } catch (error) {
        throw new Error(`JSON tidak valid di ${path}: ${error.message}`);
      }
    });

    const analysis = analyzePack(parsed, options);
    const used = new Set(analysis.taken);
    const renameMap = buildRenameMap(parsed, options, used);
    const bindingMap = buildBindingMap(analysis, options, used);
    const variables = options.dummyVariables
      ? {
          options,
          used,
          depth: options.chainDepth,
          referenced: analysis.referencedVariables,
          protectedNames: options.protectedVariables,
          stats: { wrapped: 0, dummies: 0, skipped: 0 }
        }
      : null;

    const rewrite = createRewriter({ renameMap, bindingMap, variables });
    const serialize = options.unicodeEscape ? createUnicodeSerializer() : JSON.stringify;

    // Urutan keluaran: file sumber (urutan masukan), lalu file chunk, lalu `_ui_defs.json` baru.
    const chunker = options.chunk
      ? createChunker(
          options,
          used,
          parsed.map((doc) => doc.path)
        )
      : null;
    const fallbackBase = parsed.map((doc) => uiBaseOf(doc.path)).find(Boolean) ?? FALLBACK_UI_BASE;
    const sourceOutputs = [];
    const chunkOutputs = [];
    const removed = [];

    for (const doc of parsed) {
      const namespace = doc.data?.namespace;
      const split = chunker?.split(doc, fallbackBase);

      if (split?.emptied) {
        removed.push(doc.path);
      } else {
        sourceOutputs.push({
          path: doc.path,
          source: doc,
          origin: "source",
          data: rewrite(split ? split.remainder : doc.data, namespace, doc.path)
        });
      }
      for (const chunk of split?.chunks ?? []) {
        chunkOutputs.push({
          path: chunk.path,
          source: null,
          origin: "chunk",
          data: rewrite(chunk.data, namespace, chunk.path)
        });
      }
    }

    const createdOutputs = [];
    const uiDefs = chunker ? registerUiDefs(sourceOutputs, createdOutputs, chunker.entriesByBase, chunker.removedByBase) : { updated: 0, created: 0, skipped: 0, dropped: 0 };

    let commentsAdded = 0;
    const files = [...sourceOutputs, ...chunkOutputs, ...createdOutputs].map(({ path, source, origin, data }) => {
      let output = serialize(data);
      if (options.insertComments) {
        const random = mulberry32(xmur3(`${options.seed}:comments:${path}`));
        const commented = addComments(output, options, random);
        output = commented.text;
        commentsAdded += commented.count;
      }
      return {
        path,
        text: output,
        origin,
        bytesBefore: source ? byteLength(source.text) : 0,
        bytesAfter: byteLength(output)
      };
    });

    let elementsTotal = 0;
    let vanillaManaged = 0;
    for (const { namespace, name } of eachElement(parsed)) {
      elementsTotal++;
      // Override bawaan (menurut aturan awal) yang pengguna pilih untuk tetap diproses.
      if (isVanillaOverride(namespace, name, options) && isManaged(namespace, name, options)) vanillaManaged++;
    }

    return {
      files,
      removed,
      renameMap,
      bindingMap,
      chunkMap: chunker?.chunkMap ?? new Map(),
      seed: options.seed,
      // File asal yang dikosongkan ikut dihitung di "sebelum", supaya perbandingan ukuran jujur.
      bytesBefore: parsed.reduce((sum, doc) => sum + byteLength(doc.text), 0),
      bytesAfter: files.reduce((sum, file) => sum + file.bytesAfter, 0),
      stats: {
        unicodeEscape: options.unicodeEscape,
        dummyVariables: options.dummyVariables,
        renameBindings: options.renameBindings,
        insertComments: options.insertComments,
        commentsAdded,
        variablesWrapped: variables?.stats.wrapped ?? 0,
        dummiesAdded: variables?.stats.dummies ?? 0,
        variablesSkipped: variables?.stats.skipped ?? 0,
        bindingsRenamed: bindingMap.size,
        elementsTotal,
        excludedCount: elementsTotal - renameMap.size,
        vanillaManaged,
        chunk: options.chunk,
        chunkFiles: chunker?.stats.files ?? 0,
        chunkFolders: chunker?.directoryCount ?? 0,
        chunkElements: chunker?.stats.elements ?? 0,
        chunkEmptied: chunker?.stats.emptied ?? 0,
        chunkFallbackBase: chunker?.stats.fallbackBase ?? false,
        uiDefsUpdated: uiDefs.updated,
        uiDefsCreated: uiDefs.created,
        uiDefsSkipped: uiDefs.skipped,
        uiDefsDropped: uiDefs.dropped
      }
    };
  }

  const CRC_TABLE = (() => {
    const table = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      table[n] = c >>> 0;
    }
    return table;
  })();

  function crc32(bytes) {
    let crc = 0xffffffff;
    for (let i = 0; i < bytes.length; i++) crc = CRC_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
    return (crc ^ 0xffffffff) >>> 0;
  }

  function concatBytes(chunks) {
    const result = new Uint8Array(chunks.reduce((sum, chunk) => sum + chunk.length, 0));
    let offset = 0;
    for (const chunk of chunks) {
      result.set(chunk, offset);
      offset += chunk.length;
    }
    return result;
  }

  /** ZIP tanpa kompresi ("store"). @param {{name: string, data: Uint8Array}[]} files */
  function createZip(files, now = new Date()) {
    const dosTime = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1);
    const dosDate = ((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();

    const body = [];
    const directory = [];
    let offset = 0;

    for (const { name, data } of files) {
      const nameBytes = encoder.encode(name.replace(/\\/g, "/").replace(/^\/+/, ""));
      const crc = crc32(data);

      const local = new Uint8Array(30 + nameBytes.length);
      const lv = new DataView(local.buffer);
      lv.setUint32(0, 0x04034b50, true);
      lv.setUint16(4, 20, true);
      lv.setUint16(6, 0x0800, true); // nama file UTF-8
      lv.setUint16(8, 0, true); // tanpa kompresi
      lv.setUint16(10, dosTime, true);
      lv.setUint16(12, dosDate, true);
      lv.setUint32(14, crc, true);
      lv.setUint32(18, data.length, true);
      lv.setUint32(22, data.length, true);
      lv.setUint16(26, nameBytes.length, true);
      local.set(nameBytes, 30);

      const entry = new Uint8Array(46 + nameBytes.length);
      const ev = new DataView(entry.buffer);
      ev.setUint32(0, 0x02014b50, true);
      ev.setUint16(4, 20, true);
      ev.setUint16(6, 20, true);
      ev.setUint16(8, 0x0800, true);
      ev.setUint16(12, dosTime, true);
      ev.setUint16(14, dosDate, true);
      ev.setUint32(16, crc, true);
      ev.setUint32(20, data.length, true);
      ev.setUint32(24, data.length, true);
      ev.setUint16(28, nameBytes.length, true);
      ev.setUint32(42, offset, true);
      entry.set(nameBytes, 46);

      body.push(local, data);
      directory.push(entry);
      offset += local.length + data.length;
    }

    const directorySize = directory.reduce((sum, entry) => sum + entry.length, 0);
    const end = new Uint8Array(22);
    const dv = new DataView(end.buffer);
    dv.setUint32(0, 0x06054b50, true);
    dv.setUint16(8, files.length, true);
    dv.setUint16(10, files.length, true);
    dv.setUint32(12, directorySize, true);
    dv.setUint32(16, offset, true);

    return concatBytes([...body, ...directory, end]);
  }

  /* ================================================================== */
  /* 6. Antarmuka                                                        */
  /* ================================================================== */

  function initUI() {
    const $ = (id) => document.getElementById(id);
    // excluded = id elemen yang dikecualikan; known = id yang pernah tampil, agar pilihan pengguna
    // tidak ditimpa nilai awal saat daftar dibangun ulang.
    const state = { files: new Map(), result: null, excluded: new Set(), known: new Set(), filter: "" };

    const ui = {
      dropzone: $("dropzone"),
      pickFiles: $("pick-files"),
      pickFolder: $("pick-folder"),
      inputFiles: $("input-files"),
      inputFolder: $("input-folder"),
      fileList: $("file-list"),
      fileHint: $("file-hint"),
      seed: $("opt-seed"),
      seedRandom: $("seed-random"),
      prefix: $("opt-prefix"),
      length: $("opt-length"),
      unicode: $("opt-unicode"),
      variables: $("opt-variables"),
      bindings: $("opt-bindings"),
      comments: $("opt-comments"),
      commentOptions: $("comment-options"),
      commentText: $("opt-comment-text"),
      commentDensity: $("opt-comment-density"),
      chain: $("opt-chain"),
      protectedVariables: $("opt-variable-protect"),
      bindingPatterns: $("opt-binding-patterns"),
      chunk: $("opt-chunk"),
      chunkOptions: $("chunk-options"),
      chunkFolders: $("opt-chunk-folders"),
      chunkDepth: $("opt-chunk-depth"),
      chunkSize: $("opt-chunk-size"),
      elementsCard: $("elements-card"),
      elSearch: $("el-search"),
      elExcludeAll: $("el-exclude-all"),
      elInvert: $("el-invert"),
      elIncludeAll: $("el-include-all"),
      elSummary: $("el-summary"),
      elWarn: $("el-warn"),
      elGroups: $("el-groups"),
      run: $("run"),
      status: $("status"),
      results: $("results"),
      stats: $("stats"),
      resultList: $("result-list"),
      resultRemoved: $("result-removed"),
      downloadZip: $("download-zip"),
      downloadMap: $("download-map")
    };

    /* ---------- helper ---------- */

    function h(tag, props = {}, ...children) {
      const node = document.createElement(tag);
      for (const [key, value] of Object.entries(props)) {
        if (key === "class") node.className = value;
        else if (key.startsWith("on")) node.addEventListener(key.slice(2), value);
        else if (value !== false && value != null) node.setAttribute(key, value === true ? "" : value);
      }
      node.append(...children.filter(Boolean));
      return node;
    }

    const formatBytes = (bytes) => (bytes < 1024 ? `${bytes} B` : `${(bytes / 1024).toFixed(1)} KB`);
    const baseName = (path) => path.slice(path.lastIndexOf("/") + 1);

    function setStatus(message, kind = "") {
      ui.status.textContent = message;
      ui.status.className = `status${kind ? ` is-${kind}` : ""}`;
    }

    function download(name, data, type) {
      const url = URL.createObjectURL(new Blob([data], { type }));
      const link = h("a", { href: url, download: name });
      document.body.append(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    }

    async function copyText(text) {
      try {
        await navigator.clipboard.writeText(text);
        return true;
      } catch {
        const area = h("textarea", { style: "position:fixed;opacity:0" });
        area.value = text;
        document.body.append(area);
        area.select();
        const ok = document.execCommand("copy");
        area.remove();
        return ok;
      }
    }

    /* ---------- daftar file ---------- */

    function hideResults() {
      state.result = null;
      ui.results.hidden = true;
    }

    function renderFiles() {
      const entries = [...state.files.values()];

      ui.fileList.replaceChildren(
        ...entries.map((entry) =>
          h(
            "li",
            { class: `file-item${entry.error ? " is-invalid" : ""}` },
            h(
              "div",
              { class: "item-head" },
              h("span", { class: "item-name", title: entry.path }, entry.path),
              h("span", { class: `badge${entry.error ? " is-error" : ""}` }, entry.error ? "Error" : "OK"),
              h(
                "button",
                {
                  type: "button",
                  class: "icon-btn",
                  "aria-label": `Hapus ${entry.path}`,
                  onclick: () => {
                    state.files.delete(entry.path);
                    hideResults();
                    renderFiles();
                  }
                },
                "✕"
              )
            ),
            entry.error ? h("p", { class: "item-error" }, entry.error) : null
          )
        )
      );

      const invalid = entries.filter((entry) => entry.error).length;
      ui.run.disabled = entries.length === 0 || invalid > 0;
      if (invalid > 0) setStatus(`${invalid} file tidak valid. Perbaiki atau hapus dulu sebelum lanjut.`, "error");
      else if (ui.status.classList.contains("is-error")) setStatus("");

      renderElements();
    }

    async function addFiles(items) {
      let skipped = 0;

      for (const { file, path } of items) {
        const fromFolder = path.includes("/");
        const accepted = /\.json$/i.test(path) && (!fromFolder || /(^|\/)ui\//.test(path));
        if (!accepted) {
          skipped++;
          continue;
        }

        const text = await file.text();
        let error = null;
        try {
          parseJsonc(text);
        } catch (e) {
          error = e.message;
        }
        state.files.set(path, { path, text, error });
      }

      ui.fileHint.textContent = skipped ? `${skipped} file dilewati (bukan .json atau berada di luar folder ui/).` : "";
      hideResults();
      renderFiles();
    }

    const fromInput = (fileList) => Array.from(fileList, (file) => ({ file, path: file.webkitRelativePath || file.name }));

    /* ---------- seret & lepas (termasuk folder) ---------- */

    const readEntries = (reader) => new Promise((resolve, reject) => reader.readEntries(resolve, reject));

    async function walkEntry(entry, out) {
      if (entry.isFile) {
        const file = await new Promise((resolve, reject) => entry.file(resolve, reject));
        out.push({ file, path: entry.fullPath.replace(/^\//, "") });
        return;
      }
      if (!entry.isDirectory) return;

      const reader = entry.createReader();
      for (;;) {
        const batch = await readEntries(reader);
        if (!batch.length) break;
        for (const child of batch) await walkEntry(child, out);
      }
    }

    async function collectDropped(dataTransfer) {
      // webkitGetAsEntry harus dipanggil sinkron sebelum await pertama.
      const entries = Array.from(dataTransfer.items || [], (item) => item.webkitGetAsEntry?.()).filter(Boolean);
      if (!entries.length) return fromInput(dataTransfer.files);

      const out = [];
      for (const entry of entries) await walkEntry(entry, out);
      return out;
    }

    /* ---------- daftar elemen (klik untuk mengecualikan) ---------- */

    let elements = [];

    function elementChip(element) {
      return h(
        "button",
        {
          type: "button",
          class: "chip",
          "data-id": element.id,
          "data-search": `${element.name} ${element.key} ${element.path}`.toLowerCase(),
          "aria-pressed": "false",
          disabled: element.locked,
          title: element.locked ? `${element.key}: nama berisi "/" (mengubah kontrol bersarang milik game), jadi tidak diubah` : `${element.key}\n${element.path}`
        },
        element.name,
        element.locked ? h("span", { class: "chip-note" }, "terkunci") : null
      );
    }

    /** Perbarui tampilan chip, pencarian, tombol grup, dan ringkasan dari `state` tanpa membangun ulang daftar. */
    function syncElements() {
      let locked = 0;
      let excluded = 0;
      let vanillaIncluded = 0;
      for (const element of elements) {
        if (element.locked) locked++;
        else if (state.excluded.has(element.id)) excluded++;
        else if (element.excluded) vanillaIncluded++; // override bawaan yang dipilih untuk diproses
      }

      for (const node of ui.elGroups.querySelectorAll(".chip")) {
        const on = !node.disabled && state.excluded.has(node.dataset.id);
        node.classList.toggle("is-excluded", on);
        node.setAttribute("aria-pressed", String(!node.disabled && !on));
        node.hidden = Boolean(state.filter) && !node.dataset.search.includes(state.filter);
      }

      for (const group of ui.elGroups.querySelectorAll(".el-group")) {
        const open = [...group.querySelectorAll(".chip:not([hidden]):not(:disabled)")];
        const all = group.querySelectorAll(".chip:not(:disabled)");
        const stillIncluded = [...all].filter((node) => !state.excluded.has(node.dataset.id)).length;
        const toggle = group.querySelector(".group-toggle");

        group.hidden = !group.querySelector(".chip:not([hidden])");
        toggle.disabled = open.length === 0;
        toggle.textContent = open.length && open.every((node) => state.excluded.has(node.dataset.id)) ? "Sertakan" : "Kecualikan";
        group.querySelector(".group-count").textContent = `${stillIncluded}/${all.length} diproses`;
      }

      const shown = ui.elGroups.querySelectorAll(".chip:not([hidden])").length;
      const included = elements.length - locked - excluded;
      ui.elSummary.textContent = elements.length ? `${elements.length} elemen: ${included} diproses, ${excluded + locked} dikecualikan` + (locked ? ` (${locked} terkunci)` : "") + (state.filter ? `. Tampil ${shown} sesuai pencarian.` : ".") : 'Belum ada elemen: tidak ada file yang punya "namespace".';

      ui.elWarn.hidden = vanillaIncluded === 0;
      ui.elWarn.textContent = `Peringatan: ${vanillaIncluded} elemen di namespace bawaan game ikut diproses. ` + "Kalau itu override elemen asli game (mis. hud_screen), mengacak namanya membuat override tidak berlaku lagi.";
    }

    function renderElements() {
      const valid = [...state.files.values()].filter((entry) => !entry.error);
      ui.elementsCard.hidden = valid.length === 0;

      elements = valid.length ? listElements(valid.map(({ path, text }) => ({ path, text }))) : [];

      // Elemen baru mengikuti pilihan awalnya; yang sudah pernah tampil mempertahankan pilihan pengguna.
      const current = new Set(elements.map((element) => element.id));
      for (const id of [...state.known]) {
        if (current.has(id)) continue;
        state.known.delete(id);
        state.excluded.delete(id);
      }
      for (const element of elements) {
        if (state.known.has(element.id)) continue;
        state.known.add(element.id);
        if (element.excluded && !element.locked) state.excluded.add(element.id);
      }

      const groups = new Map();
      for (const element of elements) {
        if (!groups.has(element.namespace)) groups.set(element.namespace, []);
        groups.get(element.namespace).push(element);
      }

      ui.elGroups.replaceChildren(...[...groups].map(([namespace, items]) => h("section", { class: "el-group", "data-namespace": namespace }, h("header", { class: "el-head" }, h("span", { class: "el-ns", title: namespace }, namespace), items[0].vanilla ? h("span", { class: "badge is-vanilla" }, "bawaan") : null, h("span", { class: "item-meta group-count" }), h("button", { type: "button", class: "btn btn-small btn-ghost group-toggle" }, "Kecualikan")), h("div", { class: "chips" }, ...items.map(elementChip)))));
      syncElements();
    }

    /** Ubah pilihan untuk chip yang sedang tampil dan bisa diklik; `scope` membatasi ke satu grup. */
    function changeExclusion(mode, scope = ui.elGroups) {
      const ids = [...scope.querySelectorAll(".chip:not([hidden]):not(:disabled)")].map((node) => node.dataset.id);
      const next = (id) => (mode === "invert" ? !state.excluded.has(id) : mode === "exclude");
      for (const id of ids) {
        if (next(id)) state.excluded.add(id);
        else state.excluded.delete(id);
      }
      hideResults();
      syncElements();
    }

    /* ---------- hasil ---------- */

    function stat(label, value, mono = false) {
      return h("div", { class: "stat" }, h("dt", {}, label), h("dd", { class: mono ? "mono" : "" }, value));
    }

    const uiDefsLabel = (stats) => {
      if (stats.uiDefsSkipped) return "dilewati";
      if (stats.uiDefsCreated) return "dibuat baru";
      return stats.uiDefsDropped ? `diperbarui (-${stats.uiDefsDropped})` : "diperbarui";
    };

    function resultItem(file) {
      const copyButton = h(
        "button",
        {
          type: "button",
          class: "btn btn-small",
          onclick: async () => {
            const ok = await copyText(file.text);
            copyButton.textContent = ok ? "Tersalin ✓" : "Gagal menyalin";
            setTimeout(() => (copyButton.textContent = "Salin"), 1500);
          }
        },
        "Salin"
      );
      const limit = 3000;
      const preview = file.text.length > limit ? `${file.text.slice(0, limit)}\n… (dipotong)` : file.text;

      return h(
        "li",
        { class: "result-item" },
        h("div", { class: "item-head" }, h("span", { class: `item-name${file.origin === "chunk" ? " is-wrap" : ""}`, title: file.path }, file.path), file.origin === "source" ? null : h("span", { class: "badge" }, file.origin === "chunk" ? "chunk" : "baru"), h("span", { class: "item-meta" }, file.origin === "source" ? `${formatBytes(file.bytesBefore)} → ${formatBytes(file.bytesAfter)}` : formatBytes(file.bytesAfter))),
        h(
          "div",
          { class: "result-actions" },
          copyButton,
          h(
            "button",
            {
              type: "button",
              class: "btn btn-small btn-ghost",
              onclick: () => download(baseName(file.path), file.text, "application/json")
            },
            "Unduh"
          )
        ),
        h("details", {}, h("summary", {}, "Lihat hasil"), h("pre", {}, preview))
      );
    }

    function renderResults() {
      const { result } = state;
      if (!result) return;
      const { stats } = result;

      ui.stats.replaceChildren(
        ...[
          stat("File diproses", String(result.files.length)),
          stat("Nama diacak", String(result.renameMap.size)),
          stats.renameBindings && stat("Binding diacak", String(stats.bindingsRenamed)),
          stats.dummyVariables && stat("Variabel dibungkus", `${stats.variablesWrapped} (+${stats.dummiesAdded} dummy)`),
          stats.dummyVariables && stats.variablesSkipped > 0 && stat("Variabel dilewati", `${stats.variablesSkipped} (tanpa induk)`),
          stats.unicodeEscape && stat("Escape unicode", "Aktif"),
          stats.insertComments && stat("Komentar disisipkan", String(stats.commentsAdded)),
          stats.excludedCount > 0 && stat("Dikecualikan", `${stats.excludedCount} dari ${stats.elementsTotal}`),
          stats.vanillaManaged > 0 && stat("Bawaan ikut diproses", String(stats.vanillaManaged)),
          stats.chunk && stat("Elemen dipindah", String(stats.chunkElements)),
          stats.chunk && stat("File chunk", `${stats.chunkFiles} di ${stats.chunkFolders} folder`),
          stats.chunk && stats.chunkEmptied > 0 && stat("File asal dihapus", String(stats.chunkEmptied)),
          stats.chunk && stats.chunkFiles > 0 && stat("_ui_defs.json", uiDefsLabel(stats)),
          stat("Ukuran", `${formatBytes(result.bytesBefore)} → ${formatBytes(result.bytesAfter)}`),
          stat("Seed", result.seed, true)
        ].filter(Boolean)
      );

      const items = result.files.map(resultItem);
      const chunkItems = items.filter((_, index) => result.files[index].origin === "chunk");
      const rest = items.filter((_, index) => result.files[index].origin !== "chunk");

      ui.resultList.replaceChildren(...rest, chunkItems.length ? h("li", { class: "result-group" }, h("details", {}, h("summary", {}, `File chunk (${chunkItems.length})`), h("ul", { class: "result-list" }, ...chunkItems))) : null);

      ui.resultRemoved.hidden = result.removed.length === 0;
      ui.resultRemoved.textContent = result.removed.length ? `File asal yang semua elemennya sudah dipindah ke chunk tidak ikut di hasil: ${result.removed.join(", ")}.` : "";

      ui.results.hidden = false;
    }

    /* ---------- aksi ---------- */

    function readOptions() {
      return {
        seed: ui.seed.value,
        namePrefix: ui.prefix.value,
        nameLength: ui.length.value,
        unicodeEscape: ui.unicode.checked,
        dummyVariables: ui.variables.checked,
        renameBindings: ui.bindings.checked,
        insertComments: ui.comments.checked,
        commentTexts: ui.commentText.value,
        commentDensity: ui.commentDensity.value,
        chainDepth: ui.chain.value,
        protectedVariables: ui.protectedVariables.value,
        bindingPatterns: ui.bindingPatterns.value,
        excludedElements: [...state.excluded],
        chunk: ui.chunk.checked,
        chunkFolders: ui.chunkFolders.value,
        chunkDepth: ui.chunkDepth.value,
        chunkSize: ui.chunkSize.value
      };
    }

    function summarize(result) {
      const { stats } = result;
      const parts = [`Selesai: ${result.files.length} file diproses, ${result.renameMap.size} nama diacak.`];
      if (stats.renameBindings && stats.bindingsRenamed === 0) parts.push("Tidak ada binding kustom yang cocok pola.");
      if (stats.dummyVariables && stats.variablesWrapped === 0) parts.push("Tidak ada variabel yang bisa dibungkus.");
      if (stats.dummyVariables && stats.variablesSkipped > 0) {
        parts.push(`${stats.variablesSkipped} variabel dilewati karena ada langsung di kontrol tingkat atas (tidak punya induk di file).`);
      }
      if (stats.vanillaManaged > 0) {
        parts.push(`${stats.vanillaManaged} elemen di namespace bawaan ikut diproses: override elemen asli game bisa tidak berlaku lagi.`);
      }
      if (stats.chunk) {
        if (stats.chunkFiles === 0) {
          parts.push("Tidak ada elemen yang bisa dipindah (semua dikecualikan).");
        } else {
          parts.push(`${stats.chunkElements} elemen dipecah ke ${stats.chunkFiles} file di ${stats.chunkFolders} folder.`);
          if (stats.chunkEmptied) parts.push(`${stats.chunkEmptied} file asal sudah kosong dan tidak disertakan.`);
          if (stats.uiDefsCreated) parts.push("_ui_defs.json belum ada di file yang dimuat, jadi dibuat baru. Kalau packmu sudah punya, muat file itu agar isinya tidak tertimpa.");
          if (stats.uiDefsSkipped) parts.push("_ui_defs.json yang ada bukan objek JSON, jadi tidak diubah: daftarkan file chunk secara manual.");
          if (stats.chunkFallbackBase) parts.push("Sebagian file tidak berada di folder ui/, jadi chunk ditaruh di ui/ pada akar hasil. Pilih folder pack agar strukturnya tepat.");
        }
      }
      return parts.join(" ");
    }

    function handleRun() {
      try {
        const documents = [...state.files.values()].map(({ path, text }) => ({ path, text }));
        state.result = obfuscate(documents, readOptions());
        renderResults();
        setStatus(summarize(state.result), "ok");
      } catch (error) {
        hideResults();
        setStatus(error.message, "error");
      }
    }

    /* ---------- pasang event ---------- */

    ui.pickFiles.addEventListener("click", () => ui.inputFiles.click());
    ui.pickFolder.addEventListener("click", () => ui.inputFolder.click());

    for (const input of [ui.inputFiles, ui.inputFolder]) {
      input.addEventListener("change", async () => {
        await addFiles(fromInput(input.files));
        input.value = "";
      });
    }

    ui.dropzone.addEventListener("dragover", (event) => {
      event.preventDefault();
      ui.dropzone.classList.add("is-over");
    });
    ui.dropzone.addEventListener("dragleave", () => ui.dropzone.classList.remove("is-over"));
    ui.dropzone.addEventListener("drop", async (event) => {
      event.preventDefault();
      ui.dropzone.classList.remove("is-over");
      await addFiles(await collectDropped(event.dataTransfer));
    });

    ui.seedRandom.addEventListener("click", () => {
      ui.seed.value = randomSeed();
    });

    ui.comments.addEventListener("change", () => {
      ui.commentOptions.hidden = !ui.comments.checked;
    });

    ui.chunk.addEventListener("change", () => {
      ui.chunkOptions.hidden = !ui.chunk.checked;
    });

    ui.elGroups.addEventListener("click", (event) => {
      const toggle = event.target.closest(".group-toggle");
      if (toggle) {
        const group = toggle.closest(".el-group");
        const open = [...group.querySelectorAll(".chip:not([hidden]):not(:disabled)")];
        const allExcluded = open.every((node) => state.excluded.has(node.dataset.id));
        changeExclusion(allExcluded ? "include" : "exclude", group);
        return;
      }

      const node = event.target.closest(".chip");
      if (!node || node.disabled) return;
      const id = node.dataset.id;
      if (state.excluded.has(id)) state.excluded.delete(id);
      else state.excluded.add(id);
      hideResults();
      syncElements();
    });

    ui.elSearch.addEventListener("input", () => {
      state.filter = ui.elSearch.value.trim().toLowerCase();
      syncElements();
    });
    ui.elExcludeAll.addEventListener("click", () => changeExclusion("exclude"));
    ui.elIncludeAll.addEventListener("click", () => changeExclusion("include"));
    ui.elInvert.addEventListener("click", () => changeExclusion("invert"));

    ui.run.addEventListener("click", handleRun);

    ui.downloadZip.addEventListener("click", () => {
      if (!state.result) return;
      const entries = state.result.files.map((file) => ({ name: file.path, data: encoder.encode(file.text) }));
      download("jsonui-obfuscated.zip", createZip(entries), "application/zip");
    });

    ui.downloadMap.addEventListener("click", () => {
      if (!state.result) return;
      const map = JSON.stringify(
        {
          controls: Object.fromEntries(state.result.renameMap),
          bindings: Object.fromEntries(state.result.bindingMap),
          chunks: Object.fromEntries(state.result.chunkMap),
          removedFiles: state.result.removed
        },
        null,
        2
      );
      download("jsonui-name-map.json", map, "application/json");
    });

    ui.seed.value = randomSeed();
    renderFiles();
  }

  /* ================================================================== */
  /* Ekspor & inisialisasi                                               */
  /* ================================================================== */

  if (typeof module !== "undefined" && module.exports) {
    module.exports = { stripJsonc, parseJsonc, obfuscate, listElements, createZip, crc32, randomSeed };
  }

  if (typeof document !== "undefined") {
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", initUI);
    else initUI();
  }
})();
