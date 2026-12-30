/**
 * API Node.js untuk JSON UI Obfuscator (Minecraft Bedrock).
 */

import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);

const core = (() => {
  const module = { exports: {} };
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.JsonUiCore = factory();
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const encoder = new TextEncoder();
  const byteLength = (text) => encoder.encode(text).length;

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
        while (j < length && source[j] !== '"') j += source[j] === '\\' ? 2 : 1;
        push(source.slice(i, j + 1));
        i = j + 1;
        continue;
      }

      if (ch === '/' && source[i + 1] === '/') {
        while (i < length && source[i] !== '\n') i++;
        continue;
      }

      if (ch === '/' && source[i + 1] === '*') {
        const end = source.indexOf('*/', i + 2);
        i = end === -1 ? length : end + 2;
        continue;
      }

      if ((ch === '}' || ch === ']') && out[lastSignificant] === ',') {
        out[lastSignificant] = '';
      }

      push(ch, !/\s/.test(ch));
      i++;
    }

    return out.join('');
  }

  const parseJsonc = (source) => JSON.parse(stripJsonc(source.replace(/^﻿/, '')));

  const VANILLA_NAMESPACES = [
    'hud', 'chat', 'pause', 'start', 'play', 'settings', 'inventory', 'crafting',
    'server_form', 'long_form', 'death', 'progress', 'world_loading', 'persona',
    'common', 'common_buttons', 'common_dialogs', 'common_tabs', 'common_toggles',
    'common_store', 'ui_template_buttons', 'ui_template_tabs', 'ui_template_dialogs',
  ];

  const BUILTIN_BINDINGS = new Set([
    '#visible', '#enabled', '#text', '#texture', '#color', '#alpha', '#layer', '#ignored', '#uv',
    '#size_binding_x', '#size_binding_y', '#clip_ratio', '#item_id_aux', '#hover_text',
    '#title_text', '#form_text', '#form_button_text', '#form_button_texture',
    '#collection_index', '#toggle_state',
  ]);

  const ALPHABET = '0123456789abcdefghijklmnopqrstuvwxyz';

  const toList = (value) =>
    (Array.isArray(value) ? value : String(value ?? '').split(/[\n,]+/))
      .map((item) => String(item).trim())
      .filter(Boolean);

  const setToArray = (value) => (value instanceof Set ? [...value] : value);

  function randomSeed() {
    const webCrypto = globalThis.crypto ?? require('node:crypto').webcrypto;
    const bytes = webCrypto.getRandomValues(new Uint8Array(8));
    return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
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
    const namePrefix = String(raw.namePrefix ?? 'o').trim() || 'o';
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(namePrefix)) {
      throw new Error('Awalan nama harus diawali huruf atau underscore dan hanya berisi huruf, angka, atau underscore.');
    }

    const length = Math.trunc(Number(raw.nameLength ?? 8));
    if (!Number.isFinite(length) || length < 4 || length > 32) {
      throw new Error('Panjang nama harus antara 4 dan 32.');
    }

    const chainDepth = Math.trunc(Number(raw.chainDepth ?? 1));
    if (!Number.isFinite(chainDepth) || chainDepth < 1 || chainDepth > 5) {
      throw new Error('Jumlah variabel dummy harus antara 1 dan 5.');
    }

    const commentDensity = Math.trunc(Number(raw.commentDensity ?? 100));
    if (!Number.isFinite(commentDensity) || commentDensity < 1 || commentDensity > 100) {
      throw new Error('Kepadatan komentar harus antara 1 dan 100.');
    }

    const chunk = Boolean(raw.chunk);
    const chunkSize = Math.trunc(Number(raw.chunkSize ?? 5));
    if (chunk && (!Number.isFinite(chunkSize) || chunkSize < 1 || chunkSize > 100)) {
      throw new Error('Jumlah elemen per file chunk harus antara 1 dan 100.');
    }

    const chunkDepth = Math.trunc(Number(raw.chunkDepth ?? 2));
    if (chunk && (!Number.isFinite(chunkDepth) || chunkDepth < 0 || chunkDepth > MAX_CHUNK_DEPTH)) {
      throw new Error(`Kedalaman folder acak harus antara 0 dan ${MAX_CHUNK_DEPTH}.`);
    }

    return {
      seed: String(raw.seed ?? '').trim() || randomSeed(),
      namePrefix,
      nameLength: length,
      protectedNamespaces: new Set([...VANILLA_NAMESPACES, ...toList(raw.protectedNamespaces)]),
      protectedNames: new Set(toList(raw.protectedNames)),
      excludedElements: raw.excludedElements == null ? null : new Set(toList(setToArray(raw.excludedElements))),
      patterns: compilePatterns(toList(raw.renamePatterns ?? '^custom_')),
      chunk,
      chunkFolders: normalizeChunkFolders(raw.chunkFolders, chunk),
      chunkDepth,
      chunkSize,
      unicodeEscape: Boolean(raw.unicodeEscape),
      dummyVariables: Boolean(raw.dummyVariables),
      chainDepth,
      protectedVariables: new Set(toList(raw.protectedVariables).map((name) => (name.startsWith('$') ? name : `$${name}`))),
      renameBindings: Boolean(raw.renameBindings),
      bindingPatterns: compilePatterns(toList(raw.bindingPatterns ?? '^#custom_')),
      insertComments: Boolean(raw.insertComments),
      commentTexts: toCommentTexts(raw.commentTexts ?? 'obfuscated'),
      commentDensity,
    };
  }

  function toCommentTexts(value) {
    const lines = (Array.isArray(value) ? value : String(value).split(/\r?\n/))
      .map((line) => String(line).replace(/\*\//g, '* /').trim())
      .filter(Boolean);
    return lines.length ? lines : [''];
  }

  const CHUNK_FOLDER = /^\.?[A-Za-z0-9_-]{1,40}$/;
  const MAX_CHUNK_FOLDERS = 50;
  const MAX_CHUNK_DEPTH = 4;

  function normalizeChunkFolders(value, enabled) {
    if (!enabled) return [];
    const names = toList(value);
    if (!names.length) throw new Error('Chunk butuh minimal satu nama folder.');

    const seen = new Set();
    const folders = [];
    for (const name of names) {
      if (!CHUNK_FOLDER.test(name)) {
        throw new Error(
          `Nama folder chunk "${name}" tidak valid. Boleh diawali satu titik (mis. .nperma), lalu huruf, angka, "_" atau "-" (maks. 40 karakter).`,
        );
      }
      if (seen.has(name.toLowerCase())) continue;
      seen.add(name.toLowerCase());
      folders.push(name);
    }
    if (folders.length > MAX_CHUNK_FOLDERS) throw new Error(`Folder chunk paling banyak ${MAX_CHUNK_FOLDERS}.`);
    return folders;
  }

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

  const VARIABLE_TOKEN = /\$[A-Za-z_]\w*/g;
  const BINDING_TOKEN = /#[A-Za-z_]\w*/g;
  const BINDING_REPLACE = /#[A-Za-z_]\w*(?![\w$])/g;
  const PURE_BINDING = /^#[A-Za-z_]\w*$/;

  const variableName = (key) => key.split('|')[0];

  function scan(node, hooks) {
    if (typeof node === 'string') {
      hooks.string?.(node);
    } else if (Array.isArray(node)) {
      for (const item of node) scan(item, hooks);
    } else if (node !== null && typeof node === 'object') {
      for (const [key, value] of Object.entries(node)) {
        hooks.property?.(key, value);
        scan(value, hooks);
      }
    }
  }

  function analyzePack(parsed, options) {
    const analysis = {
      referencedVariables: new Set(),
      overrides: new Set(),
      blockedBindings: new Set(),
      taken: new Set(),
    };
    if (!options.dummyVariables && !options.renameBindings) return analysis;

    const hooks = {
      property(key, value) {
        if (key.startsWith('$')) analysis.taken.add(variableName(key).slice(1));
        if (typeof value !== 'string' || !PURE_BINDING.test(value)) return;
        if (key === 'binding_name_override') analysis.overrides.add(value);
        else if (key === 'target_property_name') analysis.blockedBindings.add(value);
      },
      string(text) {
        for (const match of text.matchAll(VARIABLE_TOKEN)) {
          analysis.referencedVariables.add(match[0]);
          analysis.taken.add(match[0].slice(1));
        }
        for (const match of text.matchAll(BINDING_TOKEN)) {
          analysis.taken.add(match[0].slice(1));
          if (text[match.index + match[0].length] === '$') analysis.blockedBindings.add(match[0]);
        }
      },
    };

    for (const { data } of parsed) scan(data, hooks);
    return analysis;
  }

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

  const definitionName = (key) => {
    const at = key.indexOf('@');
    return at === -1 ? key : key.slice(0, at);
  };

  const isElementKey = (key) => key !== 'namespace' && !key.startsWith('$');
  const isNestedName = (name) => name.includes('/');
  const isVanillaOverride = (namespace, name, options) =>
    options.protectedNamespaces.has(namespace) && !options.patterns.some((pattern) => pattern.test(name));

  function isManaged(namespace, name, options) {
    if (isNestedName(name) || options.protectedNames.has(name)) return false;
    return options.excludedElements
      ? !options.excludedElements.has(`${namespace}.${name}`)
      : !isVanillaOverride(namespace, name, options);
  }

  function* eachElement(documents) {
    const seen = new Set();
    for (const doc of documents) {
      const namespace = doc.data?.namespace;
      if (!isObject(doc.data) || typeof namespace !== 'string') continue;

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

  function buildRenameMap(documents, options, used) {
    const renameMap = new Map();
    for (const { id, namespace, name } of eachElement(documents)) {
      if (isManaged(namespace, name, options)) renameMap.set(id, generateName(id, options, used));
    }
    return renameMap;
  }

  function listElements(documents, rawOptions = {}) {
    const rules = {
      protectedNamespaces: new Set([...VANILLA_NAMESPACES, ...toList(rawOptions.protectedNamespaces)]),
      patterns: compilePatterns(toList(rawOptions.renamePatterns ?? '^custom_')),
    };

    const parsed = [];
    for (const { path, text } of documents) {
      try {
        parsed.push({ path, data: parseJsonc(text) });
      } catch {
        // Abaikan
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
        excluded: locked || isVanillaOverride(namespace, name, rules),
      };
    });
  }

  const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

  function isLiteral(value) {
    const simple = (item) =>
      typeof item === 'number' || typeof item === 'boolean' || (typeof item === 'string' && !item.includes('$'));
    return Array.isArray(value) ? value.every(simple) : simple(value);
  }

  function createRewriter({ renameMap, bindingMap, variables }) {
    let docId = '';
    let counter = 0;

    const resolve = (ref, currentNamespace) => {
      const dot = ref.indexOf('.');
      const namespace = dot === -1 ? currentNamespace : ref.slice(0, dot);
      const name = dot === -1 ? ref : ref.slice(dot + 1);
      const renamed = renameMap.get(`${namespace}.${name}`);
      if (!renamed) return ref;
      return dot === -1 ? renamed : `${namespace}.${renamed}`;
    };

    const rewriteKey = (key, namespace, isDefinition) => {
      const at = key.indexOf('@');
      const name = at === -1 ? key : key.slice(0, at);
      
      let renamed = name;
      if (isDefinition) {
        const slash = name.indexOf('/');
        if (slash !== -1) {
          const base = name.slice(0, slash);
          const mapped = renameMap.get(`${namespace}.${base}`);
          if (mapped) renamed = mapped + name.slice(slash);
        } else {
          renamed = renameMap.get(`${namespace}.${name}`) || name;
        }
      }
      
      return at === -1 ? renamed : `${renamed}@${resolve(key.slice(at + 1), namespace)}`;
    };

    const rewriteValue = (value, namespace) => {
      if (typeof value !== 'string') return value;
      const text = bindingMap.size ? value.replace(BINDING_REPLACE, (token) => bindingMap.get(token) ?? token) : value;
      if (text.startsWith('@')) return `@${resolve(text.slice(1), namespace)}`;
      return text.includes('.') ? resolve(text, namespace) : text;
    };

    const isWrappable = (key, value) => {
      if (!variables || !key.startsWith('$')) return false;
      const name = variableName(key);
      return variables.referenced.has(name) && !variables.protectedNames.has(name) && isLiteral(value);
    };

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

    const walkChildren = (list, namespace, ancestors) =>
      list.map((item) => {
        if (!isObject(item)) return walkValue(item, namespace);
        const result = {};
        for (const [key, value] of Object.entries(item)) {
          result[rewriteKey(key, namespace, false)] = isObject(value)
            ? walkControl(value, namespace, ancestors)
            : walkValue(value, namespace);
        }
        return result;
      });

    const walkModifications = (list, namespace) =>
      list.map((entry) => {
        if (!isObject(entry)) return walkValue(entry, namespace);
        const result = {};
        for (const [key, value] of Object.entries(entry)) {
          const insertsControls = key === 'value' && entry.array_name === 'controls' && Array.isArray(value);
          result[rewriteKey(key, namespace, false)] = insertsControls
            ? walkChildren(value, namespace, [])
            : walkValue(value, namespace);
        }
        return result;
      });

    const walkControl = (node, namespace, ancestors) => {
      const result = {};
      const lineage = [...ancestors, result];

      for (const [key, value] of Object.entries(node)) {
        if (key === 'controls' && Array.isArray(value)) {
          result[key] = walkChildren(value, namespace, lineage);
          continue;
        }
        if (key === 'modifications' && Array.isArray(value)) {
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

    return (data, namespace, documentId = '') => {
      docId = documentId;
      counter = 0;
      if (!isObject(data)) return walkValue(data, namespace);

      const result = {};
      for (const [key, value] of Object.entries(data)) {
        result[rewriteKey(key, namespace, true)] = isObject(value)
          ? walkControl(value, namespace, [])
          : walkValue(value, namespace);
      }
      return result;
    };
  }

  function createUnicodeSerializer() {
    const cache = new Map();

    const escapeString = (text) => {
      let escaped = cache.get(text);
      if (escaped === undefined) {
        escaped = '"';
        for (let i = 0; i < text.length; i++) escaped += `\\u${text.charCodeAt(i).toString(16).padStart(4, '0')}`;
        escaped += '"';
        cache.set(text, escaped);
      }
      return escaped;
    };

    const serialize = (node) => {
      if (typeof node === 'string') return escapeString(node);
      if (Array.isArray(node)) return `[${node.map(serialize).join(',')}]`;
      if (node !== null && typeof node === 'object') {
        return `{${Object.entries(node)
          .map(([key, value]) => `${escapeString(key)}:${serialize(value)}`)
          .join(',')}}`;
      }
      return JSON.stringify(node);
    };

    return serialize;
  }

  const JSON_TOKEN = /"(?:[^"\\]|\\.)*"|[{}\[\]:,]|[^\s"{}\[\]:,]+/g;

  function addComments(text, { commentTexts, commentDensity }, random) {
    const tokens = text.match(JSON_TOKEN) ?? [];
    const chance = commentDensity / 100;
    const parts = tokens.length ? [tokens[0]] : [];
    let count = 0;

    for (let i = 1; i < tokens.length; i++) {
      const previous = tokens[i - 1];
      const next = tokens[i];
      const allowed = next !== ':' && !(previous === '{' && next === '}') && !(previous === '[' && next === ']');
      const label = commentTexts[Math.floor(random() * commentTexts.length)];
      if (allowed && random() < chance) {
        parts.push(label ? `/** ${label} */` : '/** */');
        count++;
      }
      parts.push(next);
    }

    return { text: parts.join(''), count };
  }

  const FALLBACK_UI_BASE = 'ui/';
  const CHUNK_REUSE_CHANCE = 0.5;

  function uiBaseOf(path) {
    const match = /^(?:.*?\/)?ui\//.exec(path);
    return match ? match[0] : null;
  }

  const uiDefsPath = (path, base) => `ui/${base === null ? path : path.slice(base.length)}`;

  function shuffle(list, random) {
    const items = [...list];
    for (let i = items.length - 1; i > 0; i--) {
      const j = Math.floor(random() * (i + 1));
      [items[i], items[j]] = [items[j], items[i]];
    }
    return items;
  }

  function createChunker(options, used, existingPaths) {
    const roots = options.chunkFolders;
    const takenPaths = new Set(existingPaths.map((path) => path.toLowerCase()));
    let cursor = Math.floor(mulberry32(xmur3(`${options.seed}:chunk-start`))() * roots.length);

    const chunkMap = new Map();
    const entriesByBase = new Map();
    const removedByBase = new Map();
    const trees = new Map();
    const directories = new Set();
    const stats = { elements: 0, files: 0, emptied: 0, fallbackBase: false };

    const push = (map, base, value) => {
      if (!map.has(base)) map.set(base, []);
      map.get(base).push(value);
    };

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
          name = generateName(`chunkdir:${treeKey}/${parts.slice(1).join('/')}:${node.children.size}`, options, used);
          node.children.set(name, { children: new Map() });
        }
        parts.push(name);
        node = node.children.get(name);
      }
      return parts.join('/');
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

    function split({ path, data }, fallbackBase) {
      const untouched = { remainder: data, chunks: [], emptied: false };
      const namespace = data?.namespace;
      if (!isObject(data) || typeof namespace !== 'string') return untouched;

      const allKeys = Object.keys(data).filter(isElementKey);
      
      const grouped = new Map();
      for (const key of allKeys) {
        const defName = definitionName(key);
        const base = defName.split('/')[0];
        if (!grouped.has(base)) grouped.set(base, []);
        grouped.get(base).push(key);
      }
      
      const movedGroups = [];
      
      for (const [base, keys] of grouped.entries()) {
        if (isManaged(namespace, base, options)) {
          movedGroups.push(keys);
        } else {
          // [PERBAIKAN ATURAN JSON UI]
          // Jika ada SATU SAJA elemen yang dipertahankan di file ini (misal elemen vanilla
          // seperti "hud_screen" atau file yang di-exclude), maka kita BATALKAN chunking
          // untuk seluruh file.
          // Memisahkan elemen kustom ke file chunk lain akan merusak urutan pemuatan (loading order)
          // di _ui_defs.json, menyebabkan error "template tidak ditemukan" karena dipanggil
          // di file vanilla namun dideklarasikan pada chunk file yang dimuat paling bawah.
          return untouched; 
        }
      }
      
      if (!movedGroups.length) return untouched;

      const ownBase = uiBaseOf(path);
      const base = ownBase ?? fallbackBase;
      if (ownBase === null) stats.fallbackBase = true;

      const sharedKeys = Object.keys(data).filter((key) => key.startsWith('$'));
      const remainder = { namespace };
      
      const random = mulberry32(xmur3(`${options.seed}:chunk:${path}`));
      const shuffledGroups = shuffle(movedGroups, random);
      const chunks = [];

      for (let i = 0; i < shuffledGroups.length; i += options.chunkSize) {
        const root = roots[cursor++ % roots.length];
        const directory = chooseDirectory(base, root, random);
        const chunkPath = newFilePath(base, directory, `${path}:${i}`);

        const body = { namespace };
        for (const key of sharedKeys) body[key] = data[key];
        
        const chunkGroups = shuffledGroups.slice(i, i + options.chunkSize);
        for (const keys of chunkGroups) {
          for (const key of keys) {
            body[key] = data[key];
            chunkMap.set(`${namespace}.${definitionName(key)}`, chunkPath);
            stats.elements++;
          }
        }

        chunks.push({ path: chunkPath, data: body });
        stats.files++;
        directories.add(`${base}${directory}`);
        push(entriesByBase, base, uiDefsPath(chunkPath, base));
      }

      stats.emptied++;
      push(removedByBase, base, uiDefsPath(path, ownBase));
      
      return { remainder, chunks, emptied: true };
    }

    return {
      split,
      chunkMap,
      entriesByBase,
      removedByBase,
      stats,
      get directoryCount() {
        return directories.size;
      },
    };
  }

  function registerUiDefs(sourceOutputs, createdOutputs, entriesByBase, removedByBase) {
    const result = { updated: 0, created: 0, skipped: 0, dropped: 0 };
    const normalize = (entry) => String(entry).replace(/^\.?\/+/, '').toLowerCase();

    for (const [base, entries] of entriesByBase) {
      const target = sourceOutputs.find(
        (output) => output.path === `${base}_ui_defs.json` || (base === FALLBACK_UI_BASE && output.path === '_ui_defs.json'),
      );

      if (!target) {
        createdOutputs.push({ path: `${base}_ui_defs.json`, source: null, origin: 'created', data: { ui_defs: entries } });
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
          stats: { wrapped: 0, dummies: 0, skipped: 0 },
        }
      : null;

    const rewrite = createRewriter({ renameMap, bindingMap, variables });
    const serialize = options.unicodeEscape ? createUnicodeSerializer() : JSON.stringify;

    const chunker = options.chunk ? createChunker(options, used, parsed.map((doc) => doc.path)) : null;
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
          origin: 'source',
          data: rewrite(split ? split.remainder : doc.data, namespace, doc.path),
        });
      }
      for (const chunk of split?.chunks ?? []) {
        chunkOutputs.push({
          path: chunk.path,
          source: null,
          origin: 'chunk',
          data: rewrite(chunk.data, namespace, chunk.path),
        });
      }
    }

    const createdOutputs = [];
    const uiDefs = chunker
      ? registerUiDefs(sourceOutputs, createdOutputs, chunker.entriesByBase, chunker.removedByBase)
      : { updated: 0, created: 0, skipped: 0, dropped: 0 };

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
        bytesAfter: byteLength(output),
      };
    });

    let elementsTotal = 0;
    let vanillaManaged = 0;
    for (const { namespace, name } of eachElement(parsed)) {
      elementsTotal++;
      if (isVanillaOverride(namespace, name, options) && isManaged(namespace, name, options)) vanillaManaged++;
    }

    return {
      files,
      removed,
      renameMap,
      bindingMap,
      chunkMap: chunker?.chunkMap ?? new Map(),
      seed: options.seed,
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
        uiDefsDropped: uiDefs.dropped,
      },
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

  function createZip(files, now = new Date()) {
    const dosTime = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1);
    const dosDate = ((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();

    const body = [];
    const directory = [];
    let offset = 0;

    for (const { name, data } of files) {
      const nameBytes = encoder.encode(name.replace(/\\/g, '/').replace(/^\/+/, ''));
      const crc = crc32(data);

      const local = new Uint8Array(30 + nameBytes.length);
      const lv = new DataView(local.buffer);
      lv.setUint32(0, 0x04034b50, true);
      lv.setUint16(4, 20, true);
      lv.setUint16(6, 0x0800, true);
      lv.setUint16(8, 0, true);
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

  return { stripJsonc, parseJsonc, obfuscate, listElements, createZip, crc32, randomSeed };
});

  return module.exports;
})();

const UI_DIR = 'ui';

class ObfuscateParamError extends TypeError {
  constructor(message) {
    super(message);
    this.name = 'ObfuscateParamError';
  }
}

const fail = (message) => {
  throw new ObfuscateParamError(message);
};

const isPlainObject = (value) => Object.prototype.toString.call(value) === '[object Object]';

function editDistance(a, b) {
  let previous = Array.from({ length: b.length + 1 }, (_, index) => index);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) {
      row[j] = Math.min(previous[j] + 1, row[j - 1] + 1, previous[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    previous = row;
  }
  return previous[b.length];
}

function closestKey(key, allowed) {
  if (key.length < 4) return null;
  const ranked = allowed.map((name) => ({ name, distance: editDistance(key.toLowerCase(), name.toLowerCase()) })).sort((x, y) => x.distance - y.distance);
  return ranked[0] && ranked[0].distance <= 2 ? ranked[0].name : null;
}

function checkObject(value, allowed, where) {
  if (!isPlainObject(value)) fail(`${where} harus berupa objek.`);
  for (const key of Object.keys(value)) {
    if (allowed.includes(key)) continue;
    const near = closestKey(key, allowed);
    fail(`Opsi tidak dikenal: ${where}.${key}.${near ? ` Maksud Anda "${near}"?` : ''} Yang tersedia: ${allowed.join(', ')}.`);
  }
  return value;
}

function toggleSection(value, keys, where) {
  if (value === undefined || value === null || value === false) return null;
  if (value === true) return {};
  checkObject(value, [...keys, 'enabled'], where);
  if (value.enabled !== undefined) assertType(value.enabled, 'boolean', `${where}.enabled`);
  return value.enabled === false ? null : { ...value };
}

function assertType(value, type, where) {
  if (value !== undefined && typeof value !== type) fail(`${where} harus bertipe ${type}.`);
  return value;
}

const assertBoolean = (value, where) => assertType(value, 'boolean', where) ?? false;

function assertNumber(value, where) {
  if (value !== undefined && (typeof value !== 'number' || !Number.isFinite(value))) fail(`${where} harus berupa angka.`);
  return value;
}

const toArray = (value) => (value === undefined ? [] : Array.isArray(value) ? value : [value]);

function assertStringList(value, where) {
  const list = toArray(value);
  list.forEach((item, index) => assertType(item, 'string', `${where}[${index}]`));
  return list.map((item) => item.trim()).filter(Boolean);
}

function toPatternSources(value, where) {
  return toArray(value).map((item, index) => {
    if (typeof item === 'string') return item;
    if (item instanceof RegExp) {
      if (item.flags) fail(`${where}[${index}]: RegExp dengan flag (${item.flags}) tidak didukung di sini.`);
      return item.source;
    }
    return fail(`${where}[${index}] harus string atau RegExp.`);
  });
}

function normalizeRelative(raw, where) {
  const posix = String(raw).replace(/\\/g, '/').replace(/^(?:\.\/)+/, '');
  const invalid = !posix || posix.startsWith('/') || /^[A-Za-z]:/.test(posix) || posix.split('/').some((part) => part === '' || part === '.' || part === '..');
  if (invalid) fail(`${where}: path "${raw}" tidak valid (harus relatif dan tanpa "..").`);
  return posix;
}

const KEYS = {
  params: ['input', 'output', 'seed', 'naming', 'namespace', 'elements', 'protect', 'chunk'],
  input: ['dir', 'files'],
  output: ['dir', 'zip', 'map', 'clean'],
  naming: ['prefix', 'length'],
  namespace: ['excludes', 'includes'],
  elements: ['exclude', 'include', 'vanilla', 'vanillaNamespaces', 'vanillaPatterns'],
  protect: ['unicode', 'variables', 'bindings', 'comments'],
  variables: ['depth', 'skip'],
  bindings: ['patterns'],
  comments: ['texts', 'density'],
  chunk: ['folders', 'depth', 'size'],
};

const VANILLA_MODES = ['auto', 'exclude', 'include'];

function parseInput(input) {
  if (input === undefined) fail('params.input wajib diisi: { dir } atau { files }.');
  
  // PERBAIKAN: { dir: input } (sebelumnya kurang tanda titik dua)
  const spec = checkObject(typeof input === 'string' ? { dir: input } : input, KEYS.input, 'params.input');
  
  if ((spec.dir === undefined) === (spec.files === undefined)) fail('params.input harus berisi tepat satu: dir atau files.');

  if (spec.dir !== undefined) {
    assertType(spec.dir, 'string', 'params.input.dir');
    if (!spec.dir.trim()) fail('params.input.dir tidak boleh kosong.');
    return { dir: path.resolve(spec.dir) };
  }

  if (!Array.isArray(spec.files)) fail('params.input.files harus berupa array { path, text }.');
  const seen = new Set();
  const files = spec.files.map((file, index) => {
    const where = `params.input.files[${index}]`;
    checkObject(file, ['path', 'text'], where);
    assertType(file.path, 'string', `${where}.path`);
    assertType(file.text, 'string', `${where}.text`);
    if (file.text === undefined) fail(`${where}.text wajib diisi.`);
    const filePath = normalizeRelative(file.path, `${where}.path`);
    if (seen.has(filePath)) fail(`${where}.path: "${filePath}" muncul lebih dari sekali.`);
    seen.add(filePath);
    return { path: filePath, text: file.text };
  });
  return { files };
}

function parseOutput(output) {
  if (output === undefined || output === null) return null;
  const spec = checkObject(typeof output === 'string' ? { dir: output } : output, KEYS.output, 'params.output');
  for (const key of ['dir', 'zip', 'map']) {
    assertType(spec[key], 'string', `params.output.${key}`);
    if (spec[key] !== undefined && !spec[key].trim()) fail(`params.output.${key} tidak boleh kosong.`);
  }
  const clean = assertBoolean(spec.clean, 'params.output.clean');
  if (clean && spec.dir === undefined) fail('params.output.clean membutuhkan params.output.dir.');

  const resolved = {
    dir: spec.dir && path.resolve(spec.dir),
    zip: spec.zip && path.resolve(spec.zip),
    map: spec.map && path.resolve(spec.map),
    clean,
  };
  return resolved.dir || resolved.zip || resolved.map ? resolved : null;
}

const RULE_TARGETS = {
  element: {
    subject: (element) => element.id,
    exact: (text) => (text.includes('.') ? (element) => element.id === text : (element) => element.name === text),
  },
  namespace: {
    subject: (info) => info.namespace,
    exact: (text, where) => {
      if (text.includes('.')) fail(`${where}: "${text}" bukan nama namespace (tanpa titik). Untuk satu elemen pakai params.elements.`);
      return (info) => info.namespace === text;
    },
  },
};

function compileRule(rule, where, target = RULE_TARGETS.element) {
  if (typeof rule === 'function') {
    return { label: rule.name ? `fungsi ${rule.name}` : 'fungsi', test: (subject) => Boolean(rule(subject)), hits: 0 };
  }
  if (rule instanceof RegExp) {
    const regex = new RegExp(rule.source, rule.flags.replace(/[gy]/g, ''));
    return { label: String(rule), test: (subject) => regex.test(target.subject(subject)), hits: 0 };
  }
  if (typeof rule !== 'string' || !rule.trim()) return fail(`${where} harus string, RegExp, atau fungsi.`);

  const text = rule.trim();
  const literal = /^\/(.+)\/([dgimsuvy]*)$/.exec(text);
  if (literal) {
    try {
      return compileRule(new RegExp(literal[1], literal[2]), where, target);
    } catch (error) {
      return fail(`${where}: regex "${text}" tidak valid (${error.message}).`);
    }
  }
  if (text.startsWith('/')) return fail(`${where}: "${text}" tidak valid. Bentuk regex adalah /pola/flag, flag yang boleh: dgimsuvy.`);
  if (text.includes('*')) {
    const regex = new RegExp(`^${text.split('*').map((part) => part.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*')}$`);
    return { label: `"${text}"`, test: (subject) => regex.test(target.subject(subject)), hits: 0 };
  }
  return { label: `"${text}"`, test: target.exact(text, where), hits: 0 };
}

const compileRules = (value, where, target) => toArray(value).map((rule, index) => compileRule(rule, `${where}[${index}]`, target));

function parseElements(elements) {
  const spec = checkObject(elements ?? {}, KEYS.elements, 'params.elements');
  const vanilla = spec.vanilla ?? 'auto';
  if (!VANILLA_MODES.includes(vanilla)) fail(`params.elements.vanilla harus salah satu dari: ${VANILLA_MODES.join(', ')}.`);

  return {
    vanilla,
    exclude: compileRules(spec.exclude, 'params.elements.exclude'),
    include: compileRules(spec.include, 'params.elements.include'),
    vanillaNamespaces: assertStringList(spec.vanillaNamespaces, 'params.elements.vanillaNamespaces'),
    vanillaPatterns: spec.vanillaPatterns === undefined ? undefined : toPatternSources(spec.vanillaPatterns, 'params.elements.vanillaPatterns'),
  };
}

function parseNamespace(namespace) {
  const spec = checkObject(namespace ?? {}, KEYS.namespace, 'params.namespace');
  return {
    excludes: compileRules(spec.excludes, 'params.namespace.excludes', RULE_TARGETS.namespace),
    includes: compileRules(spec.includes, 'params.namespace.includes', RULE_TARGETS.namespace),
  };
}

function parseProtect(protect) {
  const spec = checkObject(protect ?? {}, KEYS.protect, 'params.protect');

  const variables = toggleSection(spec.variables, KEYS.variables, 'params.protect.variables');
  if (variables) {
    assertNumber(variables.depth, 'params.protect.variables.depth');
    variables.skip = assertStringList(variables.skip, 'params.protect.variables.skip');
  }

  const bindings = toggleSection(spec.bindings, KEYS.bindings, 'params.protect.bindings');
  if (bindings) bindings.patterns = bindings.patterns === undefined ? undefined : toPatternSources(bindings.patterns, 'params.protect.bindings.patterns');

  const comments = toggleSection(spec.comments, KEYS.comments, 'params.protect.comments');
  if (comments) {
    assertNumber(comments.density, 'params.protect.comments.density');
    comments.texts = comments.texts === undefined ? undefined : toArray(comments.texts).map((text, index) => assertType(text, 'string', `params.protect.comments.texts[${index}]`));
  }

  return { unicode: assertBoolean(spec.unicode, 'params.protect.unicode'), variables, bindings, comments };
}

function parseChunk(chunk) {
  const spec = toggleSection(chunk, KEYS.chunk, 'params.chunk');
  if (!spec) return null;
  assertNumber(spec.depth, 'params.chunk.depth');
  assertNumber(spec.size, 'params.chunk.size');
  const folders = spec.folders === undefined ? ['chunk'] : assertStringList(spec.folders, 'params.chunk.folders');
  return { folders, depth: spec.depth, size: spec.size };
}

function parseParams(params) {
  checkObject(params, KEYS.params, 'params');
  const naming = checkObject(params.naming ?? {}, KEYS.naming, 'params.naming');
  assertType(naming.prefix, 'string', 'params.naming.prefix');
  assertNumber(naming.length, 'params.naming.length');
  if (params.seed !== undefined && typeof params.seed !== 'string' && typeof params.seed !== 'number') fail('params.seed harus string atau angka.');

  return {
    input: parseInput(params.input),
    output: parseOutput(params.output),
    seed: params.seed === undefined ? undefined : String(params.seed),
    naming,
    namespace: parseNamespace(params.namespace),
    elements: parseElements(params.elements),
    protect: parseProtect(params.protect),
    chunk: parseChunk(params.chunk),
  };
}

const isJsonFile = (name) => /\.json$/i.test(name);
const byPath = (a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0);

function chooseRoot(dir, hasUiChild) {
  if (hasUiChild) return { root: dir, uiDir: path.join(dir, UI_DIR) };
  if (path.basename(dir) === UI_DIR) return { root: path.dirname(dir), uiDir: dir };
  throw new Error(`Folder ui/ tidak ditemukan di ${dir}. Arahkan params.input.dir ke folder pack (yang berisi ui/).`);
}

const missingDir = (dir) => new Error(`Folder input tidak ditemukan: ${dir}`);
const relativePosix = (root, file) => path.relative(root, file).split(path.sep).join('/');

function readPackSync(dir) {
  const stat = fs.statSync(dir, { throwIfNoEntry: false });
  if (!stat?.isDirectory()) throw missingDir(dir);
  const { root, uiDir } = chooseRoot(dir, fs.statSync(path.join(dir, UI_DIR), { throwIfNoEntry: false })?.isDirectory() ?? false);

  const documents = [];
  const walk = (current) => {
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.isFile() && isJsonFile(entry.name)) documents.push({ path: relativePosix(root, full), text: fs.readFileSync(full, 'utf8') });
    }
  };
  walk(uiDir);
  return { root, uiDir, documents: documents.sort(byPath) };
}

async function readPack(dir) {
  const fsp = fs.promises;
  const stat = await fsp.stat(dir).catch(() => null);
  if (!stat?.isDirectory()) throw missingDir(dir);
  const uiStat = await fsp.stat(path.join(dir, UI_DIR)).catch(() => null);
  const { root, uiDir } = chooseRoot(dir, uiStat?.isDirectory() ?? false);

  const walk = async (current) => {
    const entries = await fsp.readdir(current, { withFileTypes: true });
    const nested = await Promise.all(
      entries.map(async (entry) => {
        const full = path.join(current, entry.name);
        if (entry.isDirectory()) return walk(full);
        if (entry.isFile() && isJsonFile(entry.name)) return [{ path: relativePosix(root, full), text: await fsp.readFile(full, 'utf8') }];
        return [];
      }),
    );
    return nested.flat();
  };

  return { root, uiDir, documents: (await walk(uiDir)).sort(byPath) };
}

const fromMemory = (files) => ({ documents: [...files].sort(byPath) });

function ensureDocuments(input) {
  if (!input.documents.length) throw new Error('Tidak ada file .json yang bisa diproses.');
  return input;
}

function matchesAny(rules, subject) {
  let matched = false;
  for (const rule of rules) {
    if (!rule.test(subject)) continue;
    rule.hits++;
    matched = true;
  }
  return matched;
}

function decideNamespaces(list, rules) {
  const infos = new Map();
  for (const element of list) {
    const info = infos.get(element.namespace) ?? { namespace: element.namespace, vanilla: element.vanilla, elements: 0 };
    info.elements++;
    infos.set(element.namespace, info);
  }

  const decisions = new Map();
  for (const info of infos.values()) {
    Object.freeze(info);
    decisions.set(info.namespace, { included: matchesAny(rules.includes, info), excluded: matchesAny(rules.excludes, info) });
  }
  return decisions;
}

function resolveElements(spec, documents) {
  const { elements: config, namespace } = spec;
  const list = core.listElements(documents, {
    protectedNamespaces: config.vanillaNamespaces,
    renamePatterns: config.vanillaPatterns,
  });
  const byNamespace = decideNamespaces(list, namespace);

  const elements = list.map((element) => {
    const ns = byNamespace.get(element.namespace);
    const included = matchesAny(config.include, element);
    const excludedByRule = matchesAny(config.exclude, element);

    let excluded = element.excluded;
    if (element.vanilla && config.vanilla !== 'auto') excluded = config.vanilla === 'exclude';
    if (ns.included) excluded = false;
    if (ns.excluded) excluded = true;
    if (included) excluded = false;
    if (excludedByRule) excluded = true;
    return Object.freeze({ ...element, excluded: element.locked || excluded });
  });

  const warnings = [];
  const ruleSets = [
    ['elements.exclude', config.exclude, 'elemen'],
    ['elements.include', config.include, 'elemen'],
    ['namespace.excludes', namespace.excludes, 'namespace'],
    ['namespace.includes', namespace.includes, 'namespace'],
  ];
  for (const [name, rules, noun] of ruleSets) {
    for (const rule of rules) {
      if (rule.hits === 0) warnings.push({ code: 'UNMATCHED_RULE', message: `${name}: aturan ${rule.label} tidak cocok dengan ${noun} mana pun.` });
    }
  }
  return { elements, warnings };
}

function toCoreOptions(spec, excludedElements) {
  const { naming, elements, protect, chunk } = spec;
  return {
    seed: spec.seed,
    namePrefix: naming.prefix,
    nameLength: naming.length,
    protectedNamespaces: elements.vanillaNamespaces,
    renamePatterns: elements.vanillaPatterns,
    excludedElements,
    unicodeEscape: protect.unicode,
    dummyVariables: Boolean(protect.variables),
    chainDepth: protect.variables?.depth,
    protectedVariables: protect.variables?.skip,
    renameBindings: Boolean(protect.bindings),
    bindingPatterns: protect.bindings?.patterns,
    insertComments: Boolean(protect.comments),
    commentTexts: protect.comments?.texts,
    commentDensity: protect.comments?.density,
    chunk: Boolean(chunk),
    chunkFolders: chunk?.folders,
    chunkDepth: chunk?.depth,
    chunkSize: chunk?.size,
  };
}

function chunkWarnings(stats) {
  const warnings = [];
  if (stats.vanillaManaged > 0) {
    warnings.push({ code: 'VANILLA_INCLUDED', message: `${stats.vanillaManaged} override elemen bawaan game ikut diproses; override-nya bisa tidak berlaku lagi.` });
  }
  if (!stats.chunk) return warnings;
  if (stats.chunkFiles === 0) warnings.push({ code: 'NOTHING_TO_CHUNK', message: 'Tidak ada elemen yang bisa dipindah ke chunk (semua dikecualikan).' });
  if (stats.uiDefsCreated) warnings.push({ code: 'UI_DEFS_CREATED', message: '_ui_defs.json tidak ada di input, jadi dibuat baru dan hanya berisi file chunk.' });
  if (stats.uiDefsSkipped) warnings.push({ code: 'UI_DEFS_SKIPPED', message: '_ui_defs.json yang ada bukan objek JSON, jadi tidak diubah; daftarkan file chunk secara manual.' });
  if (stats.chunkFallbackBase) warnings.push({ code: 'CHUNK_FALLBACK_BASE', message: 'Sebagian file tidak berada di folder ui/, jadi chunk ditaruh di ui/ pada akar hasil.' });
  return warnings;
}

function shapeResult(raw, warnings) {
  const s = raw.stats;
  return {
    seed: raw.seed,
    files: raw.files,
    removed: raw.removed,
    maps: {
      controls: Object.fromEntries(raw.renameMap),
      bindings: Object.fromEntries(raw.bindingMap),
      chunks: Object.fromEntries(raw.chunkMap),
      removedFiles: raw.removed,
    },
    stats: {
      files: raw.files.length,
      bytes: { before: raw.bytesBefore, after: raw.bytesAfter },
      elements: { total: s.elementsTotal, renamed: raw.renameMap.size, excluded: s.excludedCount, vanillaIncluded: s.vanillaManaged },
      bindings: { renamed: s.bindingsRenamed },
      variables: { wrapped: s.variablesWrapped, dummies: s.dummiesAdded, skipped: s.variablesSkipped },
      comments: { added: s.commentsAdded },
      chunk: { elements: s.chunkElements, files: s.chunkFiles, folders: s.chunkFolders, emptiedFiles: s.chunkEmptied },
      uiDefs: { updated: s.uiDefsUpdated, created: s.uiDefsCreated, skipped: s.uiDefsSkipped, dropped: s.uiDefsDropped },
    },
    warnings: [...warnings, ...chunkWarnings(s)],
    written: null,
  };
}

function execute(spec, input) {
  const { documents } = ensureDocuments(input);
  const { elements, warnings } = resolveElements(spec, documents);
  const excludedElements = elements.filter((element) => element.excluded && !element.locked).map((element) => element.id);
  return shapeResult(core.obfuscate(documents, toCoreOptions(spec, excludedElements)), warnings);
}

const isInside = (child, parent) => {
  const relative = path.relative(parent, child);
  return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative));
};

function resolveInside(dir, relativePath) {
  const target = path.resolve(dir, ...relativePath.split('/'));
  if (!isInside(target, dir) || target === dir) fail(`Path hasil keluar dari output.dir: ${relativePath}`);
  return target;
}

function planWrite(result, output, source) {
  const plan = { dir: output.dir, files: [], cleanTarget: null, zip: output.zip, map: output.map };

  if (output.dir) {
    if (path.parse(output.dir).root === output.dir) fail('params.output.dir tidak boleh folder akar sistem.');
    if (source.root) {
      if (output.dir === source.root) fail('params.output.dir tidak boleh sama dengan folder pack masukan.');
      if (isInside(output.dir, source.uiDir)) fail('params.output.dir tidak boleh berada di dalam ui/ masukan.');
    }

    plan.files = result.files.map((file) => ({ path: resolveInside(output.dir, file.path), text: file.text }));
    if (output.clean) {
      plan.cleanTarget = path.join(output.dir, UI_DIR);
      if (source.root && (isInside(source.uiDir, plan.cleanTarget) || isInside(plan.cleanTarget, source.uiDir))) {
        fail('params.output.clean akan menghapus folder sumber; pilih output.dir lain.');
      }
    }
  }

  const mapText = output.map ? `${JSON.stringify(result.maps, null, 2)}\n` : null;
  const zipEntries = output.zip ? result.files.map((file) => ({ name: file.path, data: Buffer.from(file.text, 'utf8') })) : null;
  return { ...plan, mapText, zipEntries };
}

const parentDirs = (plan) => {
  const dirs = new Set(plan.files.map((file) => path.dirname(file.path)));
  if (plan.zip) dirs.add(path.dirname(plan.zip));
  if (plan.map) dirs.add(path.dirname(plan.map));
  return dirs;
};

const writtenInfo = (plan, cleaned) => ({
  dir: plan.dir ?? null,
  files: plan.files.length,
  zip: plan.zip ?? null,
  map: plan.map ?? null,
  cleaned,
});

function writeSync(plan) {
  if (plan.cleanTarget) fs.rmSync(plan.cleanTarget, { recursive: true, force: true });
  for (const dir of parentDirs(plan)) fs.mkdirSync(dir, { recursive: true });
  for (const file of plan.files) fs.writeFileSync(file.path, file.text, 'utf8');
  if (plan.zip) fs.writeFileSync(plan.zip, core.createZip(plan.zipEntries));
  if (plan.map) fs.writeFileSync(plan.map, plan.mapText, 'utf8');
  return writtenInfo(plan, Boolean(plan.cleanTarget));
}

async function writeAsync(plan) {
  const fsp = fs.promises;
  if (plan.cleanTarget) await fsp.rm(plan.cleanTarget, { recursive: true, force: true });
  await Promise.all([...parentDirs(plan)].map((dir) => fsp.mkdir(dir, { recursive: true })));
  await Promise.all([
    ...plan.files.map((file) => fsp.writeFile(file.path, file.text, 'utf8')),
    plan.zip && fsp.writeFile(plan.zip, core.createZip(plan.zipEntries)),
    plan.map && fsp.writeFile(plan.map, plan.mapText, 'utf8'),
  ]);
  return writtenInfo(plan, Boolean(plan.cleanTarget));
}

async function obfuscate(params) {
  const spec = parseParams(params);
  const source = spec.input.dir ? await readPack(spec.input.dir) : fromMemory(spec.input.files);
  const result = execute(spec, source);
  if (spec.output) result.written = await writeAsync(planWrite(result, spec.output, source));
  return result;
}

function obfuscateSync(params) {
  const spec = parseParams(params);
  const source = spec.input.dir ? readPackSync(spec.input.dir) : fromMemory(spec.input.files);
  const result = execute(spec, source);
  if (spec.output) result.written = writeSync(planWrite(result, spec.output, source));
  return result;
}

const parseJsonc = (text) => core.parseJsonc(String(text));

const listParams = (params) => {
  checkObject(params, ['input', 'namespace', 'elements'], 'params');
  return parseParams({ input: params.input, namespace: params.namespace, elements: params.elements });
};

const listFrom = (spec, source) => resolveElements(spec, ensureDocuments(source).documents);

async function listElements(params) {
  const spec = listParams(params);
  return listFrom(spec, spec.input.dir ? await readPack(spec.input.dir) : fromMemory(spec.input.files));
}

function listElementsSync(params) {
  const spec = listParams(params);
  return listFrom(spec, spec.input.dir ? readPackSync(spec.input.dir) : fromMemory(spec.input.files));
}

export { obfuscate, obfuscateSync, listElements, listElementsSync, parseJsonc, ObfuscateParamError };