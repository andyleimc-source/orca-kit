#!/usr/bin/env node
// bot-card：结构化待批卡片 + 材料版本指纹 + 内容版本绑定 + 出站密钥硬拦（零依赖）。
// 退出码约定：
//   3 = 同编号（或回消息同编号+联系人）已有未关卡（加 --force 可新建）
//   4 = 命中信任梯子已启用 L2 免批规则（直接执行并记 trust-ladder log；破例才加 --force）
//   5 = 材料版本指纹或审批内容版本绑定失配（verify / exec 默认硬拦；确认知情后才加 --force-stale）
//   6 = 命中真实密钥或高危凭证模式（secret-guard 硬拦，零回显）
// 子命令：
//   template [回消息|拍板|Reply|Decision] [--lang zh|en]
//   preview <spec.json|->
//   new <spec.json|-> [--force] [--fp-file <p>] [--fp-cmd <label=cmd|cmd>] [--fp <k=v>] [--dry-run]
//   update <id> <spec.json|-> [--force] [--fp-file <p>] [--fp-cmd <label=cmd|cmd>] [--fp <k=v>] [--dry-run]
//   verify <id> [--expect-hash <hex>] [--check-spec <file>] [--json]
//   exec <id> [--expect-hash <hex>] [--check-spec <file>] [--force-stale] [--json]
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { DRY, STATE_DIR, atomicWriteJson, isMainModule, langOf, loadConfig, orca, readJson } from './lib.mjs';
import { emitFootprintSafe } from './rearview.mjs';
import { BLOCK_EXIT_CODE, formatFindings, scanText } from './secret-guard.mjs';
import { evaluateCardTrust, loadTrustPolicy } from './trust-ladder.mjs';

const VALID_TYPES = new Set(['回消息', '拍板', '要你动手', '看一眼', 'Reply', 'Decision', 'Action Needed', 'FYI']);
const REPLY_TYPES = new Set(['回消息', 'Reply']);
const FYI_TYPES = new Set(['看一眼', 'FYI']);
const MAX_BODY_MESSAGES = 6;
const MAX_BODY_MSG_CHARS = 3500;
const RAW_CMD_RE = /(?:^|\s)(?:orca|node|git|ssh|curl|rm)\s+--?\w+|(?:\/[A-Za-z0-9._-]+){3,}|--confirm\b|```(?:bash|sh|zsh|shell)\b/i;
const NOISE_RE = /\bitem[:\s#]\d+|\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/i;
const TASK_PREFIX_RE = /^\s*T\d{2,5}\b/;
const CHECKLIST_TITLE_RE = /事项清单|清单[（(]\s*\d+\s*项|action\s*checklist\s*\(\d+/i;
const CHECKLIST_OPT_RE = /逐条挑|挑着办|全按推荐|pick\s+items|apply\s+all\s+recommended/i;
const JARGON_RE = /冷静池|闸门|空转|值班(?:定时|催办)|护航定时|定时护航|在办任务|parking pool|precheck gate|decay gate/i;

export function getCardDir() {
  return process.env.ORCA_KIT_CARD_DIR || join(STATE_DIR, 'bot-card');
}

function sha256Full(input) {
  return createHash('sha256').update(input).digest('hex');
}

function sha256Short(buf) {
  return sha256Full(buf).slice(0, 16);
}

function stripUrls(s) {
  return String(s || '').replace(/https?:\/\/[^\s)）>」]+/g, ' ');
}

function normalizeUnverified(val) {
  if (val == null) return [];
  const raw = Array.isArray(val) ? val : [val];
  return raw.map((x) => String(x ?? '').trim()).filter(Boolean);
}

function normalizeUndo(val) {
  if (val == null) return '';
  return String(val).replace(/\s*\n+\s*/g, ' ').trim();
}

export function canonicalJson(val) {
  if (val === undefined) return 'null';
  if (val === null || typeof val !== 'object') return JSON.stringify(val);
  if (Array.isArray(val)) return `[${val.map((x) => canonicalJson(x)).join(',')}]`;
  const keys = Object.keys(val).filter((k) => val[k] !== undefined).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(val[k])}`).join(',')}}`;
}

export function computeContentBinding(specOrRecord) {
  const s = specOrRecord || {};
  const draftPayload = {};
  if (s.reply !== undefined && s.reply !== null) draftPayload.reply = s.reply;
  if (s.draft !== undefined && s.draft !== null) draftPayload.draft = s.draft;
  const hasDraft = Object.keys(draftPayload).length > 0;
  const draft_hash = hasDraft ? sha256Full(canonicalJson(draftPayload)) : null;
  const exec_hash = s.exec !== undefined && s.exec !== null ? sha256Full(canonicalJson(s.exec)) : null;
  const bindingObj = {
    version: 1,
    type: s.type ?? null,
    title: s.title ?? null,
    reply: s.reply ?? null,
    draft: s.draft ?? null,
    exec: s.exec ?? null,
  };
  const binding_hash = sha256Full(canonicalJson(bindingObj));
  return { version: 1, bound_at: new Date().toISOString(), draft_hash, exec_hash, binding_hash };
}

export function verifyContentBinding(record, { expectHash = null, checkSpec = null } = {}) {
  const saved = record?.content_binding;
  if (!saved || !saved.binding_hash) {
    if (expectHash || checkSpec) {
      return {
        ok: false,
        skipped: false,
        diffs: [{ field: 'content_binding', reason: 'missing content_binding on legacy card', before: expectHash || 'binding', current: 'none' }],
      };
    }
    return { ok: true, skipped: true, diffs: [] };
  }
  const diffs = [];
  const recomputed = computeContentBinding(record);
  if (recomputed.draft_hash !== (saved.draft_hash ?? null)) {
    diffs.push({ field: 'draft', reason: 'stored reply/draft mutated after issue', before: saved.draft_hash, current: recomputed.draft_hash });
  }
  if (recomputed.exec_hash !== (saved.exec_hash ?? null)) {
    diffs.push({ field: 'exec', reason: 'stored exec map mutated after issue', before: saved.exec_hash, current: recomputed.exec_hash });
  }
  if (recomputed.binding_hash !== saved.binding_hash) {
    diffs.push({ field: 'binding', reason: 'stored content binding hash mismatch', before: saved.binding_hash, current: recomputed.binding_hash });
  }
  if (expectHash) {
    const exp = String(expectHash).trim().toLowerCase();
    if (exp.length < 8 || !String(saved.binding_hash).toLowerCase().startsWith(exp)) {
      diffs.push({ field: 'expect_hash', reason: 'binding hash does not match --expect-hash', before: exp, current: saved.binding_hash });
    }
  }
  if (checkSpec) {
    const sb = computeContentBinding(checkSpec);
    if (sb.draft_hash !== (saved.draft_hash ?? null)) {
      diffs.push({ field: 'check_spec.draft', reason: 'candidate reply/draft changed since issue', before: saved.draft_hash, current: sb.draft_hash });
    }
    if (sb.exec_hash !== (saved.exec_hash ?? null)) {
      diffs.push({ field: 'check_spec.exec', reason: 'candidate exec map changed since issue', before: saved.exec_hash, current: sb.exec_hash });
    }
    if (sb.binding_hash !== saved.binding_hash) {
      diffs.push({ field: 'check_spec.binding', reason: 'candidate spec differs from approved binding', before: saved.binding_hash, current: sb.binding_hash });
    }
  }
  return { ok: diffs.length === 0, skipped: false, diffs, expected: saved, current: recomputed };
}

export function parseFpCmdSpec(raw) {
  const s = String(raw || '').trim();
  if (!s) throw new Error('--fp-cmd cannot be empty');
  const eq = s.indexOf('=');
  if (eq > 0 && /^[A-Za-z0-9_.-]+$/.test(s.slice(0, eq).trim())) {
    return { kind: 'cmd', label: s.slice(0, eq).trim(), target: s.slice(eq + 1).trim() };
  }
  return { kind: 'cmd', label: s.slice(0, 32), target: s };
}

export function parseFpKvSpec(raw) {
  const s = String(raw || '').trim();
  const eq = s.indexOf('=');
  if (eq <= 0) throw new Error('--fp requires key=value');
  return { kind: 'kv', label: s.slice(0, eq).trim(), value: s.slice(eq + 1).trim() };
}

function normalizeFpSpecs(list = []) {
  return list.map((item) => (typeof item === 'string' ? { kind: 'file', target: item } : item));
}

function sampleOneFingerprint(spec) {
  if (spec.kind === 'kv') {
    return { kind: 'kv', label: spec.label, value: String(spec.value ?? '') };
  }
  if (spec.kind === 'file') {
    const abs = resolve(spec.target);
    if (!existsSync(abs)) {
      return { kind: 'file', target: abs, exists: false, size: 0, mtimeMs: 0, sha256: null };
    }
    const st = statSync(abs);
    const buf = readFileSync(abs);
    return { kind: 'file', target: abs, exists: true, size: st.size, mtimeMs: Math.floor(st.mtimeMs), sha256: sha256Short(buf) };
  }
  if (spec.kind === 'cmd') {
    const r = spawnSync(spec.target, { shell: true, encoding: 'utf8', timeout: 15_000 });
    const out = String(r.stdout || '').trim();
    const ok = !r.error && r.status === 0;
    return {
      kind: 'cmd',
      label: spec.label || spec.target.slice(0, 32),
      target: spec.target,
      ok,
      sha256: ok ? sha256Short(out) : null,
      error: ok ? null : String(r.error?.message || r.stderr || `exit ${r.status}`).trim().slice(0, 120),
    };
  }
  throw new Error(`unsupported fingerprint kind: ${spec.kind}`);
}

export function captureFingerprints(fpSpecs = []) {
  const sources = normalizeFpSpecs(fpSpecs).map(sampleOneFingerprint);
  return { captured_at: new Date().toISOString(), sources };
}

export function verifyFingerprints(saved) {
  const sources = saved?.sources || [];
  const diffs = [];
  for (const old of sources) {
    if (old.kind === 'kv') continue;
    const cur = sampleOneFingerprint(old);
    if (old.kind === 'file') {
      if (old.exists !== cur.exists || old.sha256 !== cur.sha256) {
        diffs.push({ kind: 'file', target: old.target, before: old.exists ? old.sha256 : 'missing', current: cur.exists ? cur.sha256 : 'missing' });
      }
    } else if (old.kind === 'cmd') {
      if (!cur.ok || old.ok !== cur.ok || old.sha256 !== cur.sha256) {
        diffs.push({
          kind: 'cmd',
          label: old.label,
          target: old.target,
          before: old.ok ? old.sha256 : `err:${old.error || 'fail'}`,
          current: cur.ok ? cur.sha256 : `err:${cur.error || 'fail'}`,
        });
      }
    }
  }
  return { ok: diffs.length === 0, checked: sources.filter((s) => s.kind !== 'kv').length, diffs };
}

function collectSpecTextForSecrets(spec) {
  const parts = [spec?.title, spec?.summary, spec?.checked, spec?.no_original, spec?.undo];
  for (const m of spec?.messages || []) parts.push(m?.text, m?.zh);
  for (const ev of spec?.evidence || []) parts.push(ev?.label, ev?.text, ev?.zh);
  const replies = spec?.reply ? [].concat(spec.reply) : [];
  for (const r of replies) parts.push(r?.to, r?.text, r?.zh);
  if (spec?.draft) parts.push(typeof spec.draft === 'string' ? spec.draft : JSON.stringify(spec.draft));
  if (spec?.exec) parts.push(typeof spec.exec === 'string' ? spec.exec : JSON.stringify(spec.exec));
  parts.push(...normalizeUnverified(spec?.unverified));
  return parts.filter(Boolean).join('\n');
}

export function lintCardSpec(spec, { en = false } = {}) {
  const errs = [];
  const type = String(spec?.type || '').trim();
  const title = String(spec?.title || '').trim();
  if (!VALID_TYPES.has(type)) {
    errs.push(en ? `invalid type "${type}"` : `无效卡片类型「${type}」`);
  }
  if (!title) {
    errs.push(en ? 'missing title' : '缺标题 title');
  } else {
    if (TASK_PREFIX_RE.test(title)) {
      errs.push(en ? 'title must not start with a task code (put it in spec.code)' : '标题不要以任务号开头（编号放 spec.code）');
    }
    const cleanTitle = stripUrls(title);
    if (RAW_CMD_RE.test(cleanTitle) || NOISE_RE.test(cleanTitle)) {
      errs.push(en ? 'title must not contain raw commands, internal IDs, or file paths' : '标题不要放命令、内部 ID 或文件路径');
    }
  }
  if (!FYI_TYPES.has(type) && !String(spec?.checked || '').trim()) {
    errs.push(en ? 'missing checked: explain what you verified at the source' : '缺 checked：写明发卡前去源头核验了什么');
  }
  if (REPLY_TYPES.has(type)) {
    const msgs = Array.isArray(spec?.messages) ? spec.messages : [];
    if (!msgs.length && !String(spec?.no_original || '').trim()) {
      errs.push(en ? 'Reply card requires verbatim messages[] or no_original reason' : '回消息卡需要逐字往来 messages[] 或写明 no_original 原因');
    }
    for (const [i, m] of msgs.entries()) {
      if (!String(m?.from || '').trim() || !String(m?.text || '').trim()) {
        errs.push(en ? `messages[${i}] requires from and text` : `messages[${i}] 必须含 from 和 text`);
      }
    }
    if (!String(spec?.reply?.text || '').trim()) {
      errs.push(en ? 'Reply card requires reply.text' : '回消息卡缺少拟稿全文 reply.text');
    }
  } else if (!FYI_TYPES.has(type)) {
    const hasEv = Array.isArray(spec?.evidence) && spec.evidence.length > 0;
    const hasMsg = Array.isArray(spec?.messages) && spec.messages.length > 0;
    if (!hasEv && !hasMsg && !String(spec?.no_original || '').trim()) {
      errs.push(en ? 'Decision/Action cards require evidence[] or messages[]' : '拍板/要你动手卡需要依据 evidence[] 或往来 messages[]');
    }
  }
  if (!String(spec?.summary || '').trim()) {
    errs.push(en ? 'missing summary' : '缺小结 summary');
  }
  if (!FYI_TYPES.has(type) && !spec?.exec) {
    errs.push(en ? 'missing exec map (commands/steps run after approval)' : '缺 exec：批后要执行的命令或步骤');
  }

  // 单卡单问 + 禁打包清单卡（asks 未提供时保持兼容旧版调用）
  const asks = Array.isArray(spec?.asks) ? spec.asks : [];
  if (CHECKLIST_TITLE_RE.test(title) || asks.some((q) => (q?.options || []).some((o) => CHECKLIST_OPT_RE.test(String(o))))) {
    errs.push(
      en
        ? 'bundled checklist cards are disallowed: execute small reversible chores directly, and file one card per decision'
        : '不许把多件事打包成清单卡：对内可撤小事直接办并留痕，要主人拍板的一件发一张'
    );
  }
  if (asks.length > 1) {
    errs.push(
      en
        ? `one card must ask only one question (found ${asks.length}); split into ${asks.length} cards`
        : `一张卡只问一件事（当前 ${asks.length} 问），请拆成 ${asks.length} 张卡`
    );
  }
  asks.forEach((a, i) => {
    const qText = String(a?.q || '').trim();
    if (!qText || [...qText].length > 140) {
      errs.push(en ? `asks[${i}].q must be non-empty and <= 140 chars` : `asks[${i}].q 须非空且不超过 140 字`);
    }
    if (!Array.isArray(a?.options) || a.options.length < 2) {
      errs.push(en ? `asks[${i}].options must contain at least 2 options` : `asks[${i}].options 至少需要 2 个选项`);
    }
  });

  // 可选 undo / unverified 校验
  let undoText = '';
  if (spec?.undo !== undefined && spec?.undo !== null) {
    if (typeof spec.undo !== 'string') {
      errs.push(en ? 'undo must be a string' : 'undo 必须是字符串');
    } else {
      undoText = normalizeUndo(spec.undo);
      if (undoText && [...undoText].length > 140) {
        errs.push(en ? 'undo must be <= 140 chars' : '撤回说明 undo 超过 140 字');
      }
    }
  }
  let uvList = [];
  if (spec?.unverified !== undefined && spec?.unverified !== null) {
    if (typeof spec.unverified !== 'string' && !(Array.isArray(spec.unverified) && spec.unverified.every((x) => typeof x === 'string'))) {
      errs.push(en ? 'unverified must be a string or string[]' : 'unverified 必须是字符串或字符串数组');
    } else {
      uvList = normalizeUnverified(spec.unverified);
      if ([...uvList.join('; ')].length > 300) {
        errs.push(en ? 'unverified must be <= 300 chars' : '未验盲区 unverified 超过 300 字');
      }
    }
  }

  // 面向主人的字段禁内部黑话与命令噪声（逐字原文 messages[].text / evidence[].text / reply.text 不查）
  const ownerFields = [
    ['title', title],
    ['summary', spec?.summary],
    ['undo', undoText],
    ...uvList.map((u) => ['unverified', u]),
    ...(Array.isArray(spec?.evidence) ? spec.evidence.map((e) => ['evidence.label', e?.label]) : []),
    ...(spec?.reply ? [].concat(spec.reply).map((r) => ['reply.to', r?.to]) : []),
    ...asks.flatMap((a) => [['ask.q', a?.q], ...(a?.options || []).map((o) => ['ask.option', o])]),
  ];
  for (const [where, val] of ownerFields) {
    const clean = stripUrls(val);
    const jHit = JARGON_RE.exec(clean);
    if (jHit) {
      errs.push(
        en
          ? `${where} contains internal jargon "${jHit[0]}"; rewrite plainly for the owner`
          : `${where} 含内部说法「${jHit[0]}」，请改成主人一眼看得懂的人话`
      );
    }
    if (where !== 'title' && (RAW_CMD_RE.test(clean) || NOISE_RE.test(clean))) {
      errs.push(
        en
          ? `${where} contains raw commands or internal IDs; move them to exec`
          : `${where} 含命令或内部 ID，请移到 exec`
      );
    }
  }

  return errs;
}

function formatMessageBlock(m, en) {
  const meta = [m.from, m.channel, m.at].filter(Boolean).join(' · ');
  const lines = [`**${meta}**`, String(m.text || '').trim()];
  if (m.zh) lines.push(`${en ? 'Translation' : '中文'}：${String(m.zh).trim()}`);
  return lines.join('\n');
}

export function renderCard(spec, { en = false } = {}) {
  const type = String(spec.type || '').trim();
  const title = `${type}${en ? ': ' : '：'}${String(spec.title || '').trim()}`;
  const sections = [];
  let full = null;

  const msgs = Array.isArray(spec.messages) ? spec.messages : [];
  if (msgs.length) {
    const sorted = [...msgs].sort((a, b) => (Date.parse(a.at) || 0) - (Date.parse(b.at) || 0));
    const renderedAll = sorted.map((m) => formatMessageBlock(m, en));
    const fullText = renderedAll.join('\n\n');
    let kept = renderedAll;
    if (sorted.length > MAX_BODY_MESSAGES || fullText.length > MAX_BODY_MSG_CHARS) {
      kept = renderedAll.slice(-MAX_BODY_MESSAGES);
      while (kept.length > 1 && kept.join('\n\n').length > MAX_BODY_MSG_CHARS) kept.shift();
      const omitted = sorted.length - kept.length;
      if (omitted > 0) {
        full = `# ${title}\n\n${fullText}\n`;
        kept.unshift(en ? `_(${omitted} earlier message(s) omitted; full thread attached.)_` : `_（前 ${omitted} 条已省略，完整往来见附件。）_`);
      }
    }
    sections.push(`## ${en ? 'Original Messages' : '原始往来'}\n\n${kept.join('\n\n')}`);
  } else if (spec.no_original) {
    sections.push(`## ${en ? 'Original Messages' : '原始往来'}\n\n${en ? 'Not retrieved: ' : '未取到原文：'}${String(spec.no_original).trim()}`);
  }

  const evidence = Array.isArray(spec.evidence) ? spec.evidence : [];
  if (evidence.length) {
    const evBlocks = evidence.map((e) => {
      const lbl = e.label ? `**${e.label}**\n` : '';
      return `${lbl}${String(e.text || '').trim()}`;
    });
    sections.push(`## ${en ? 'Evidence' : '原始依据'}\n\n${evBlocks.join('\n\n')}`);
  }

  if (spec.reply?.text) {
    const rLines = [];
    if (spec.reply.to) rLines.push(`${en ? 'To' : '发给'}：${spec.reply.to}`);
    rLines.push(String(spec.reply.text).trim());
    if (spec.reply.zh) rLines.push(`${en ? 'Translation' : '中文'}：${String(spec.reply.zh).trim()}`);
    sections.push(`## ${en ? 'Draft Reply' : '拟好的内容'}\n\n${rLines.join('\n')}`);
  }

  const uv = normalizeUnverified(spec.unverified);
  if (uv.length) {
    sections.push(`## ${en ? 'Unverified Blind Spots' : '未验盲区'}\n\n${uv.map((x) => `- ${x}`).join('\n')}`);
  }

  const undo = normalizeUndo(spec.undo);
  const summaryBody = undo
    ? `${String(spec.summary || '').trim()}\n\n**${en ? 'Reversible / Undo' : '能不能撤、怎么撤'}**：${undo}`
    : String(spec.summary || '').trim();
  sections.push(`## ${en ? 'Summary' : '小结'}\n\n${summaryBody}`);
  return { title, body: sections.join('\n\n'), full };
}

function recipientOf(spec) {
  return String(spec?.who || spec?.reply?.to || '').trim().toLowerCase();
}

function loadIndex(dir) {
  return readJson(join(dir, 'index.json'), { cards: {} });
}

function saveIndex(dir, idx) {
  atomicWriteJson(join(dir, 'index.json'), idx);
}

export function evaluateBotCardFlow({ spec, fpSpecs = [], cardDir = getCardDir(), policy, force = false, en = false, secretDirs }) {
  const secretRes = scanText(collectSpecTextForSecrets(spec), { dirs: secretDirs });
  if (secretRes.blocked) {
    return { ok: false, exitCode: BLOCK_EXIT_CODE, stage: 'secret', findings: secretRes.findings };
  }

  const errs = lintCardSpec(spec, { en });
  if (errs.length) return { ok: false, exitCode: 1, stage: 'lint', errors: errs };

  if (!force) {
    const trust = evaluateCardTrust(spec, policy);
    if (trust.decision === 'auto_execute') {
      return { ok: false, exitCode: 4, stage: 'trust', trust };
    }
  }

  const code = String(spec.code || '').trim().toUpperCase();
  const bot = String(spec.bot || '').trim();
  const recipient = REPLY_TYPES.has(spec.type) ? recipientOf(spec) : '';
  if (code && !force) {
    const idx = loadIndex(cardDir);
    const hit = Object.values(idx.cards || {}).find(
      (c) => c.open !== false && c.bot === bot && c.code === code && (!REPLY_TYPES.has(spec.type) || c.recipient === recipient)
    );
    if (hit) {
      return { ok: false, exitCode: 3, stage: 'dedupe', duplicate: hit };
    }
  }

  const rendered = renderCard(spec, { en });
  const fingerprints = captureFingerprints([...(spec.fingerprints || []), ...fpSpecs]);
  const content_binding = computeContentBinding(spec);
  return { ok: true, exitCode: 0, rendered, fingerprints, content_binding, code, bot, recipient };
}

function buildTemplate(typeArg, en) {
  if (en || typeArg === 'Reply' || typeArg === 'Decision') {
    if (typeArg === 'Reply' || typeArg === '回消息') {
      return {
        bot: 'Work Chief',
        code: 'T000',
        type: 'Reply',
        title: 'Plain one-line summary of the thread',
        messages: [
          { from: 'You', channel: 'Email', at: '2026-12-20T09:30:00Z', text: 'Exact sent text' },
          { from: 'Contact Name', channel: 'Email', at: '2026-12-20T14:45:00Z', text: 'Exact reply text', zh: 'Optional translation' },
        ],
        reply: { to: 'Contact Name · Email', text: 'Full draft reply text' },
        summary: 'What happened, recommendation, and why (1–2 sentences).',
        undo: 'Cannot unsend once delivered; verify wording before approving.',
        asks: [{ q: 'Send this reply?', options: ['Send', 'Edit first', 'Skip'], recommended: 1 }],
        checked: 'Re-read thread; confirmed unanswered.',
        exec: { Send: 'exact command to run', Skip: 'close item' },
      };
    }
    return {
      bot: 'Ops Guard',
      code: 'T000',
      type: 'Decision',
      title: 'One-line question the owner can answer directly',
      evidence: [{ label: 'Source log', text: 'Verbatim snippet or metric' }],
      summary: 'What happened, recommended option, and cost of inaction.',
      undo: 'State how to revert, or say clearly if irreversible.',
      asks: [{ q: 'Approve this change?', options: ['Approve', 'Hold'], recommended: 1 }],
      checked: 'Checked live status at the source.',
      exec: { Approve: 'exact command or steps' },
    };
  }
  if (typeArg === '回消息') {
    return {
      bot: '工作执行官',
      code: 'T000',
      type: '回消息',
      title: '一句大白话说清什么事',
      messages: [
        { from: '你', channel: '邮件', at: '2026-12-20T09:30:00+08:00', text: '逐字原文' },
        { from: '对方名字', channel: '邮件', at: '2026-12-20T14:45:00+08:00', text: '逐字原文', zh: '外语才填' },
      ],
      reply: { to: '发给谁、走哪个渠道', text: '拟稿全文' },
      summary: '发生了什么、建议什么、为什么，一两句',
      undo: '发出后无法撤回，批前核对措辞',
      asks: [{ q: '这么回吗？', options: ['发', '我改一下', '不回'], recommended: 1 }],
      checked: '查了哪里，确认未办完且主人未人工回过',
      exec: { 发: '完整命令', 不回: '关卡' },
    };
  }
  return {
    bot: '运维管家',
    code: 'T000',
    type: '拍板',
    title: '能直接回答的一句话',
    evidence: [{ label: '依据名称', text: '记录、数据或页面上的逐字原文' }],
    summary: '发生了什么、建议什么、不做会怎样',
    undo: '写清怎么撤回；撤不了就直说',
    asks: [{ q: '要不要这么办？', options: ['按建议办', '先不动'], recommended: 1 }],
    checked: '查了哪里确认现状',
    exec: { 按建议办: '完整命令或步骤' },
  };
}

function parseCliArgs(rawArgs) {
  const positionals = [];
  const fpSpecs = [];
  let force = false;
  let forceStale = false;
  let json = false;
  let langOpt = null;
  let expectHash = null;
  let checkSpecPath = null;
  for (let i = 0; i < rawArgs.length; i++) {
    const a = rawArgs[i];
    if (a === '--dry-run') continue;
    if (a === '--force') { force = true; continue; }
    if (a === '--force-stale') { forceStale = true; continue; }
    if (a === '--json') { json = true; continue; }
    if (a === '--lang') { langOpt = rawArgs[++i]; continue; }
    if (a === '--expect-hash') { expectHash = rawArgs[++i]; continue; }
    if (a.startsWith('--expect-hash=')) { expectHash = a.slice('--expect-hash='.length); continue; }
    if (a === '--check-spec') { checkSpecPath = rawArgs[++i]; continue; }
    if (a.startsWith('--check-spec=')) { checkSpecPath = a.slice('--check-spec='.length); continue; }
    if (a === '--fp-file') { fpSpecs.push({ kind: 'file', target: rawArgs[++i] }); continue; }
    if (a.startsWith('--fp-file=')) { fpSpecs.push({ kind: 'file', target: a.slice('--fp-file='.length) }); continue; }
    if (a === '--fp-cmd') { fpSpecs.push(parseFpCmdSpec(rawArgs[++i])); continue; }
    if (a.startsWith('--fp-cmd=')) { fpSpecs.push(parseFpCmdSpec(a.slice('--fp-cmd='.length))); continue; }
    if (a === '--fp') { fpSpecs.push(parseFpKvSpec(rawArgs[++i])); continue; }
    if (a.startsWith('--fp=')) { fpSpecs.push(parseFpKvSpec(a.slice('--fp='.length))); continue; }
    positionals.push(a);
  }
  return { positionals, fpSpecs, force, forceStale, json, langOpt, expectHash, checkSpecPath };
}

function submitToOrca(number, spec, rendered) {
  const tmp = mkdtempSync(join(tmpdir(), 'bot-card-'));
  try {
    const bodyFile = join(tmp, 'body.md');
    writeFileSync(bodyFile, rendered.body, 'utf8');
    const isFyiOnly = FYI_TYPES.has(spec.type) && !(spec.asks || []).length;
    const cmd = ['bot', 'item', 'set', String(number), '--title', rendered.title, '--status', isFyiOnly ? 'waiting' : 'needs-you', '--comment-file', bodyFile];
    if (isFyiOnly) cmd.push('--note', 'FYI');
    if (rendered.full) {
      const fullFile = join(tmp, 'full-thread.md');
      writeFileSync(fullFile, rendered.full, 'utf8');
      cmd.push('--file', fullFile);
    }
    for (const f of spec.files || []) cmd.push('--file', f);
    for (const q of spec.asks || []) {
      cmd.push('--ask', q.q);
      for (const o of q.options || []) cmd.push('--option', o);
      if (q.recommended) cmd.push('--recommended', String(q.recommended));
      if (q.multi) cmd.push('--multi');
    }
    return orca(cmd, { json: true, write: true });
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

function main() {
  const rawArgs = process.argv.slice(2);
  const cmd = rawArgs.shift();
  const cfg = loadConfig({ required: false }) || {};
  const { positionals, fpSpecs, force, forceStale, json, langOpt, expectHash, checkSpecPath } = parseCliArgs(rawArgs);
  const en = (langOpt || langOf(cfg)) === 'en';
  const cardDir = getCardDir();

  if (cmd === 'template') {
    console.log(JSON.stringify(buildTemplate(positionals[0] || (en ? 'Decision' : '拍板'), en), null, 2));
    return;
  }

  if (cmd === 'preview') {
    const spec = JSON.parse(readFileSync(!positionals[0] || positionals[0] === '-' ? 0 : positionals[0], 'utf8'));
    const secretRes = scanText(collectSpecTextForSecrets(spec));
    if (secretRes.blocked) {
      console.error(`SECRET_BLOCKED (no value echoed): ${formatFindings(secretRes.findings)}`);
      process.exit(BLOCK_EXIT_CODE);
    }
    const errs = lintCardSpec(spec, { en });
    if (errs.length) {
      console.error(errs.map((e) => `- ${e}`).join('\n'));
      process.exit(1);
    }
    const card = renderCard(spec, { en });
    console.log(`# ${card.title}\n\n${card.body}`);
    return;
  }

  if (cmd === 'new' || cmd === 'update') {
    const cardId = cmd === 'update' ? positionals.shift() : null;
    const specPath = positionals[0];
    const spec = JSON.parse(readFileSync(!specPath || specPath === '-' ? 0 : specPath, 'utf8'));
    const policy = loadTrustPolicy({ en });
    const flow = evaluateBotCardFlow({ spec, fpSpecs, cardDir, policy, force: force || cmd === 'update', en });
    if (!flow.ok) {
      if (flow.stage === 'secret') {
        emitFootprintSafe({ source: 'bot-card', runId: spec.code || 'card-new', chain: ['secret_check'], status: '!', errorCode: 'SECRET_BLOCKED' });
        console.error(`SECRET_BLOCKED (no value echoed): ${formatFindings(flow.findings)}`);
      } else if (flow.stage === 'lint') {
        emitFootprintSafe({ source: 'bot-card', runId: spec.code || 'card-new', chain: ['secret_check', 'card_lint'], status: '!', errorCode: 'CARD_LINT_ERR' });
        console.error((en ? 'Card rejected:\n' : '卡片未通过校验：\n') + flow.errors.map((e) => `- ${e}`).join('\n'));
      } else if (flow.stage === 'trust') {
        console.error(`L2 auto-execute rule matched (${flow.trust.rule.id}): execute directly and record with trust-ladder.mjs log (pass --force to override).`);
      } else if (flow.stage === 'dedupe') {
        emitFootprintSafe({ source: 'bot-card', runId: spec.code || 'card-new', chain: ['secret_check', 'card_lint', 'card_dedupe'], status: '!', errorCode: 'CARD_DUP' });
        console.error(`Duplicate open card already exists: #${flow.duplicate.id} (${flow.duplicate.title}). Update it or pass --force.`);
      }
      process.exit(flow.exitCode);
    }
    mkdirSync(cardDir, { recursive: true });
    let id = cardId;
    if (cmd === 'new') {
      if (DRY) {
        console.log(`[dry-run] create card: ${flow.rendered.title}`);
        console.log(flow.rendered.body);
        return;
      }
      const created = orca(['bot', 'item', 'add', '--bot', flow.bot, '--title', flow.rendered.title, '--description', spec.summary], { json: true, write: true });
      id = String(created?.result?.item?.number || created?.result?.number || created?.result?.id || Date.now());
    }
    submitToOrca(id, spec, flow.rendered);
    if (!DRY) {
      const record = {
        id,
        bot: flow.bot,
        code: flow.code,
        type: String(spec.type || '').trim(),
        who: flow.recipient,
        recipient: flow.recipient,
        title: String(spec.title || '').trim(),
        rendered_title: flow.rendered.title,
        reply: spec.reply ?? null,
        draft: spec.draft ?? null,
        exec: spec.exec || {},
        fingerprints: flow.fingerprints,
        content_binding: flow.content_binding,
        open: true,
        updated_at: new Date().toISOString(),
      };
      atomicWriteJson(join(cardDir, `${id}.json`), record);
      const idx = loadIndex(cardDir);
      idx.cards = idx.cards || {};
      idx.cards[id] = {
        id,
        bot: flow.bot,
        code: flow.code,
        type: record.type,
        who: flow.recipient,
        recipient: flow.recipient,
        title: flow.rendered.title,
        open: true,
      };
      saveIndex(cardDir, idx);
      emitFootprintSafe({ source: 'bot-card', runId: `card-${id}`, chain: ['secret_check', 'card_lint', 'card_trust', 'card_dedupe', 'card_binding', 'card_submit'], status: '✓' });
    }
    console.log(id);
    return;
  }

  if (cmd === 'verify' || cmd === 'exec') {
    const id = positionals[0];
    if (!id) {
      console.error(`Usage: bot-card.mjs ${cmd} <card-id> [--expect-hash <hex>] [--check-spec <file>] [--json]${cmd === 'exec' ? ' [--force-stale]' : ''}`);
      process.exit(2);
    }
    const recPath = join(cardDir, `${id}.json`);
    if (!existsSync(recPath)) {
      console.error(`card state not found: ${recPath}`);
      process.exit(1);
    }
    const rec = JSON.parse(readFileSync(recPath, 'utf8'));
    if (cmd === 'exec') {
      const execSecret = scanText(typeof rec.exec === 'string' ? rec.exec : JSON.stringify(rec.exec || {}));
      if (execSecret.blocked) {
        emitFootprintSafe({ source: 'bot-card', runId: `card-${id}`, chain: ['secret_check'], status: '!', errorCode: 'SECRET_BLOCKED' });
        console.error(`SECRET_BLOCKED (no value echoed): ${formatFindings(execSecret.findings)}`);
        process.exit(BLOCK_EXIT_CODE);
      }
    }
    const checkSpec = checkSpecPath ? JSON.parse(readFileSync(checkSpecPath, 'utf8')) : null;
    const fpCheck = verifyFingerprints(rec.fingerprints);
    const bindCheck = verifyContentBinding(rec, { expectHash, checkSpec });
    const allOk = fpCheck.ok && bindCheck.ok;
    const combined = { ok: allOk, checked: fpCheck.checked, diffs: fpCheck.diffs, binding_ok: bindCheck.ok, binding_diffs: bindCheck.diffs, binding_skipped: Boolean(bindCheck.skipped) };

    if (cmd === 'verify') {
      if (json) console.log(JSON.stringify(combined, null, 2));
      else if (allOk) console.log(`OK: ${fpCheck.checked} fingerprint(s) match${bindCheck.skipped ? '' : ', content binding verified'}.`);
      else {
        console.error(`STALE (${fpCheck.diffs.length + bindCheck.diffs.length} mismatch(es)):`);
        for (const d of fpCheck.diffs) console.error(`- [${d.kind}] ${d.label || d.target}: ${d.before} -> ${d.current}`);
        for (const d of bindCheck.diffs) console.error(`- [binding:${d.field}] ${d.reason}`);
      }
      process.exit(allOk ? 0 : 5);
    }
    if (!allOk && !forceStale) {
      emitFootprintSafe({ source: 'bot-card', runId: `card-${id}`, chain: ['card_fp', 'card_binding'], status: '!', errorCode: 'CARD_STALE' });
      if (json) console.error(JSON.stringify(combined, null, 2));
      else {
        console.error(`STALE MATERIAL OR BINDING (exit 5): card #${id} changed since issue. Re-verify or pass --force-stale after owner confirmation.`);
        for (const d of fpCheck.diffs) console.error(`- [${d.kind}] ${d.label || d.target}: ${d.before} -> ${d.current}`);
        for (const d of bindCheck.diffs) console.error(`- [binding:${d.field}] ${d.reason}`);
      }
      process.exit(5);
    }
    if (json) console.log(JSON.stringify({ id, fingerprints_ok: fpCheck.ok, binding_ok: bindCheck.ok, exec: rec.exec || {} }, null, 2));
    else {
      for (const [k, v] of Object.entries(rec.exec || {})) console.log(`${k}: ${v}`);
    }
    return;
  }

  console.error('bot-card.mjs template | preview | new | update <id> | verify <id> | exec <id>');
  process.exit(2);
}

if (isMainModule(import.meta.url)) main();
