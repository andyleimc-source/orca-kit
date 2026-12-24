#!/usr/bin/env node
// connectors：管理并探测 orca-kit 的可选连接器清单（零依赖，仅只读探测，绝不自动安装或改动系统）。
// 用法：
//   node scripts/connectors.mjs list [--category <id>] [--lang zh|en] [--json]
//   node scripts/connectors.mjs show <id> [--lang zh|en] [--json]
//   node scripts/connectors.mjs check [--lang zh|en] [--json]
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { KIT, isMainModule, langOf, loadConfig } from './lib.mjs';

const SRC_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

export function getCatalogPath() {
  if (process.env.ORCA_KIT_CONNECTORS_CATALOG) return process.env.ORCA_KIT_CONNECTORS_CATALOG;
  const installed = join(KIT, 'connectors', 'catalog.json');
  if (existsSync(installed)) return installed;
  return join(SRC_ROOT, 'connectors', 'catalog.json');
}

export function loadCatalog(catalogPath = getCatalogPath()) {
  return JSON.parse(readFileSync(catalogPath, 'utf8'));
}

export function detectConnector(entry) {
  const bins = Array.isArray(entry?.detect_bin) ? entry.detect_bin.filter(Boolean) : [];
  if (!bins.length) return { id: entry.id, status: 'manual', found: [], bins: [] };
  const cmd = process.platform === 'win32' ? 'where' : 'which';
  const found = [];
  for (const bin of bins) {
    try {
      const r = spawnSync(cmd, [bin], { encoding: 'utf8', timeout: 5000 });
      if (r.status === 0 && String(r.stdout || '').trim()) {
        found.push(bin);
      }
    } catch {
      continue;
    }
  }
  return { id: entry.id, status: found.length ? 'installed' : 'missing', found, bins };
}

export function formatCatalog(catalog, { en = false, category = null, json = false } = {}) {
  const cats = catalog.categories || [];
  const catMap = new Map(cats.map((c) => [c.id, en ? c.name_en : c.name]));
  const items = (catalog.connectors || []).filter((c) => !category || c.category === category);
  if (json) {
    return JSON.stringify({ version: catalog.version, contract: en ? catalog.contract?.en : catalog.contract?.zh, categories: cats, connectors: items }, null, 2);
  }
  const lines = [];
  lines.push(en ? 'Optional Connectors (install only what you need):' : '可选连接器（按需安装，核心框架不强制依赖）：');
  const grouped = new Map();
  for (const item of items) {
    const list = grouped.get(item.category) || [];
    list.push(item);
    grouped.set(item.category, list);
  }
  for (const [catId, list] of grouped.entries()) {
    lines.push(`\n[${catMap.get(catId) || catId}]`);
    for (const item of list) {
      const name = en ? item.name_en : item.name;
      const summary = en ? item.summary_en : item.summary;
      lines.push(`- ${item.id} (${item.kind}): ${name}`);
      lines.push(`  ${summary}`);
    }
  }
  return lines.join('\n');
}

function formatOne(item, { en = false, json = false } = {}) {
  if (json) return JSON.stringify(item, null, 2);
  return [
    `${item.id} (${item.kind}) — ${en ? item.name_en : item.name}`,
    `${en ? 'Category' : '分类'}: ${item.category}`,
    `${en ? 'Summary' : '用途'}: ${en ? item.summary_en : item.summary}`,
    `${en ? 'Install' : '接入'}: ${en ? item.install_hint_en : item.install_hint}`,
  ].join('\n');
}

function main() {
  const rawArgs = process.argv.slice(2);
  const cmd = rawArgs.shift() || 'list';
  const cfg = loadConfig({ required: false }) || {};
  const opt = (k) => {
    const i = rawArgs.indexOf(k);
    return i >= 0 ? rawArgs[i + 1] : undefined;
  };
  const langArg = opt('--lang');
  const en = (langArg || langOf(cfg)) === 'en';
  const json = rawArgs.includes('--json');
  const category = opt('--category') || null;
  const catalog = loadCatalog();

  if (cmd === 'list') {
    console.log(formatCatalog(catalog, { en, category, json }));
    return;
  }

  if (cmd === 'show') {
    const id = rawArgs.find((a, i) => !a.startsWith('--') && !(i > 0 && ['--lang', '--category'].includes(rawArgs[i - 1])));
    if (!id) {
      console.error(en ? 'Usage: connectors.mjs show <id>' : '用法：connectors.mjs show <id>');
      process.exit(2);
    }
    const item = (catalog.connectors || []).find((c) => c.id === id);
    if (!item) {
      console.error(en ? `Unknown connector: ${id}` : `未找到连接器：${id}`);
      process.exit(1);
    }
    console.log(formatOne(item, { en, json }));
    return;
  }

  if (cmd === 'check') {
    const results = (catalog.connectors || []).map((entry) => ({
      ...detectConnector(entry),
      name: en ? entry.name_en : entry.name,
      category: entry.category,
    }));
    if (json) {
      console.log(JSON.stringify({ connectors: results }, null, 2));
      return;
    }
    console.log(en ? 'Connector readiness check (read-only; all connectors are optional):' : '连接器只读探测（全部为可选配套）：');
    for (const r of results) {
      const mark = r.status === 'installed' ? '✓' : r.status === 'manual' ? '·' : '-';
      const detail =
        r.status === 'installed'
          ? (en ? `detected: ${r.found.join(', ')}` : `已检测到：${r.found.join(', ')}`)
          : r.status === 'manual'
            ? (en ? 'manual/external config' : '需按服务单独配置')
            : (en ? `not found (${r.bins.join(', ')})` : `未安装（${r.bins.join(', ')}）`);
      console.log(`${mark} ${r.id} — ${r.name} [${detail}]`);
    }
    return;
  }

  console.error('connectors.mjs list [--category <id>] | show <id> | check [--lang zh|en] [--json]');
  process.exit(2);
}

if (isMainModule(import.meta.url)) main();
