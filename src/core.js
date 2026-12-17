/* WipeScope core: ACT network log parser + wipe analyzer.
 * Works in browser and Node. No dependencies.
 */
(function (root) {
  'use strict';

  const JOBS = {
    0x13: 'PLD', 0x14: 'MNK', 0x15: 'WAR', 0x16: 'DRG', 0x17: 'BRD', 0x18: 'WHM', 0x19: 'BLM',
    0x1B: 'SMN', 0x1C: 'SCH', 0x1D: 'ROG', 0x1E: 'NIN', 0x1F: 'MCH', 0x20: 'DRK', 0x21: 'AST',
    0x22: 'SAM', 0x23: 'RDM', 0x25: 'GNB', 0x26: 'DNC', 0x27: 'RPR', 0x28: 'SGE', 0x29: 'VPR', 0x2A: 'PCT',
  };
  const ROLE = {};
  ['PLD', 'WAR', 'DRK', 'GNB'].forEach((j) => (ROLE[j] = 'tank'));
  ['WHM', 'SCH', 'AST', 'SGE'].forEach((j) => (ROLE[j] = 'healer'));

  // Mitigation-related statuses (JP client), by kind:
  //   boss   = debuff on the enemy that lowers its damage
  //   party  = damage reduction on players from a party-wide action
  //   shield = barrier
  //   self   = personal / single-target cooldown (mostly tanks)
  // Partial list; extend as needed.
  const MIT_INFO = {};
  const addMit = (kind, names) => names.forEach((n) => (MIT_INFO[n] = kind));
  addMit('boss', ['リプライザル', 'アドル', '牽制', 'ディスマントル']);
  addMit('party', ['野戦治療の陣：効果', '怒濤の計', '運命の輪', 'サンサイン', 'テンパランス：効果', 'ケーラコレ', 'ホーリズム',
    '守りのサンバ', 'トルバドゥール', 'タクティシャン', 'マジックバリア', 'ダークミッショナリー', 'ハート・オブ・ライト',
    'パッセージ・オブ・アームズ：効果', 'フェイイルミネーション', 'セラフィックイルミネーション', 'シールドウォール',
    'エクストリームガード', 'コラプシブル', 'ディフェンダー']);
  addMit('shield', ['鼓舞', 'セラフィックヴェール', 'ニュートラルセクト', 'ディヴァインヴェール', 'インプロビゼーション・フィニッシュ',
    'エウクラシア・プログノシス', 'エウクラシア・ディアグノシス', 'パンハイマ', 'ハイマ', 'ディヴァインベニゾン', 'ディヴァインカレス',
    '星天交差', 'ラディアントイージス', 'テンペラコート', 'テンペラグラッサ', 'シェイクオフ', 'ブラックナイト', 'ビエルゴの塔',
    'エクストリームガード［バリア］', 'ニュートラルセクト［バリア］']);
  addMit('self', ['ランパート', 'センチネル', 'ガーディアン', 'ホーリーシェルトロン', 'ナイトの堅守', 'インターベンション', 'ブルワーク',
    'ヴェンジェンス', 'ダムネーション', '原初の血気', '原初の猛り', 'ブラッドウィップ', 'スリル・オブ・バトル', 'ホルムギャング',
    'シャドウウォール', 'シャドウヴィジル', 'シャドウヴィジル［被］', 'ダークマインド', 'オブレーション', 'リビングデッド',
    'ウォーキングデッド', 'カモフラージュ', 'ネビュラ', 'グレートネビュラ', 'ハート・オブ・ストーン', 'ハート・オブ・コランダム',
    'ボーライド', 'インビンシブル', 'アームズレングス', 'エクザルテーション', 'アクアヴェール', 'タウロコレ', 'クラーシス']);
  // English client names (reports from FF Logs may use them)
  addMit('boss', ['Reprisal', 'Addle', 'Feint', 'Dismantled']);
  addMit('party', ['Sacred Soil', 'Desperate Measures', 'Collective Unconscious', 'Sun Sign', 'Temperance', 'Kerachole', 'Holos',
    'Shield Samba', 'Troubadour', 'Tactician', 'Magick Barrier', 'Dark Missionary', 'Heart of Light', 'Passage of Arms',
    'Fey Illumination', 'Seraphic Illumination', 'Shield Wall', 'Stronghold']);
  addMit('shield', ['Galvanize', 'Seraphic Veil', 'Neutral Sect', 'Divine Veil', 'Improvised Finish', 'Eukrasian Prognosis',
    'Eukrasian Diagnosis', 'Panhaima', 'Haima', 'Divine Benison', 'Divine Caress', 'Intersection', 'Radiant Aegis', 'Tempera Coat',
    'Tempera Grassa', 'Shake It Off', 'Blackest Night', 'The Spire']);
  addMit('self', ['Rampart', 'Sentinel', 'Guardian', 'Holy Sheltron', "Knight's Resolve", 'Intervention', 'Bulwark', 'Vengeance',
    'Damnation', 'Bloodwhetting', 'Raw Intuition', 'Thrill of Battle', 'Holmgang', 'Shadow Wall', 'Shadowed Vigil', 'Dark Mind',
    'Oblation', 'Living Dead', 'Walking Dead', 'Camouflage', 'Nebula', 'Great Nebula', 'Heart of Stone', 'Heart of Corundum',
    'Superbolide', 'Hallowed Ground', "Arm's Length", 'Exaltation', 'Aquaveil', 'Taurochole', 'Krasis']);
  const MITIGATION = new Set(Object.keys(MIT_INFO));
  const ENEMY_SIDE_MIT = new Set(Object.keys(MIT_INFO).filter((n) => MIT_INFO[n] === 'boss'));
  // status IDs of the mitigations above, so they are recognised whatever language ACT writes the log in
  let MIT_IDS = new Set();
  let ENEMY_MIT_IDS = new Set();
  // Japanese names by game ID (data/names.json), loaded only when a pull needs them
  const L10N = { a: null, s: null, n: null, ne: null, p: null };   // p: player actions (from pactions.json)
  // area of player actions {id hex: [radius, centred on target]} (data/pfx.json), for showing area heals / buffs / mitigation
  let PFX = {}, PFX_NAMES = {};
  function configure(o) {
    if (o.pfx) PFX = o.pfx;
    if (o.pfxNames) PFX_NAMES = o.pfxNames;
    if (o.mitIds) { MIT_IDS = new Set(o.mitIds.all); ENEMY_MIT_IDS = new Set(o.mitIds.boss); }
    if (o.names) Object.assign(L10N, o.names);
    if (o.pactNames) L10N.p = o.pactNames;
  }
  // auto-attacks: the game's own name (攻撃 / attack) or an unnamed action detected as one; shown as AA
  const AUTO_RE = /^(攻撃|attack|AA)$/i;
  const isAuto = (name) => AUTO_RE.test(name || '');
  const normHex = (id) => { const v = parseInt(id, 16); return isNaN(v) ? String(id) : v.toString(16).toUpperCase(); };
  const isLatin = (x) => typeof x === 'string' && /[A-Za-z]/.test(x) && !/[\u3040-\u30ff\u4e00-\u9fff]/.test(x);
  const actionJa = (id, name) => (L10N.a && L10N.a[normHex(id)]) || (/^unknown_/i.test(name || '') ? `技 ${normHex(id)}` : name);
  const statusJa = (id, name) => (L10N.s && L10N.s[normHex(id)]) || (/^unknown_/i.test(name || '') ? `効果 ${normHex(id)}` : name);
  const npcJa = (e) => (L10N.n && e.nid && L10N.n[e.nid]) || (L10N.ne && e.name && L10N.ne[String(e.name).trim().toLowerCase()]) || e.name;
  // does this pull carry names that are not Japanese (English ACT, FF Logs)?
  function needsNames(pull) {
    if (pull._source === 'fflogs') return true;
    const probe = (x) => isLatin(x) && !/^(unknown|item)_/i.test(x) && !isAuto(x);
    return pull.casts.some((c) => probe(c.name)) || pull.events.slice(0, 400).some((e) => probe(e.name))
      || pull.status.slice(0, 400).some((st) => probe(st.name));
  }
  // rewrite action / status / enemy names to Japanese by game ID (idempotent)
  function localize(pull) {
    const key = (L10N.a ? 'a' : '') + (L10N.n ? 'n' : '') + (L10N.p ? 'p' : '');
    if (pull._loc === key) return pull;
    for (const e of Object.values(pull.enemies)) { if (e.name0 === undefined) e.name0 = e.name; e.name = npcJa({ nid: e.nid, name: e.name0 }); }
    if (pull.names) for (const [id, e] of Object.entries(pull.enemies)) if (pull.names[id] !== undefined) pull.names[id] = e.name;
    const en = (id, fb) => (pull.enemies[id] ? pull.enemies[id].name : fb);
    // an action with no name that one enemy uses on one player every ~3 s is its auto-attack
    // (a steady 2-4 s rhythm, aimed at the top-enmity player: mostly the tanks, or the same person in a row; one or several targets per swing)
    const unnamed = {};
    for (const e of pull.events) {
      const n0 = e.name0 === undefined ? e.name : e.name0;
      if (e.tgt && /^unknown_/i.test(n0 || '')) (unnamed[e.src + '|' + e.id] = unnamed[e.src + '|' + e.id] || []).push(e);
    }
    const autoKeys = new Set();
    for (const [k, evs] of Object.entries(unnamed)) {
      // a swing may hit several players (cleaving / AoE auto-attacks): group hits within 300 ms into one swing
      const sw = [];
      for (const e of evs.slice().sort((x, y) => x.t - y.t)) {
        const last = sw[sw.length - 1];
        if (last && e.t - last.t <= 300) last.tg.add(e.tgt); else sw.push({ t: e.t, main: e.tgt, tg: new Set([e.tgt]) });
      }
      if (sw.length < 3) continue;
      const gaps = sw.slice(1).map((x, i) => x.t - sw[i].t).filter((g) => g < 10000).sort((x, y) => x - y);
      const med = gaps[Math.floor(gaps.length / 2)];
      if (gaps.length < 2 || med < 2000 || med > 4000) continue;
      // the top-enmity player is in every swing: mostly a tank, or the same person swing after swing
      const onTank = sw.filter((x) => [...x.tg].some((id) => ROLE[pull.jobs[id]] === 'tank')).length / sw.length;
      const keep = sw.slice(1).filter((x, i) => [...x.tg].some((id) => sw[i].tg.has(id))).length / (sw.length - 1);
      if (onTank >= 0.5 || keep >= 0.7) autoKeys.add(k);
    }
    for (const e of pull.events) {
      if (e.name0 === undefined) e.name0 = e.name;
      e.name = autoKeys.has(e.src + '|' + e.id) || isAuto(e.name0) ? 'AA' : actionJa(e.id, e.name0);
    }
    for (const c of pull.casts) {
      if (c.name0 === undefined) { c.name0 = c.name; c.srcName0 = c.srcName; }
      c.name = actionJa(c.id, c.name0); c.srcName = en(c.src, c.srcName0);
    }
    for (const e of pull.pfx || []) { if (e.name0 === undefined) e.name0 = e.name; e.name = /^unknown_|^[A-Za-z]/i.test(e.name0) && L10N.a && L10N.a[e.id] ? L10N.a[e.id] : e.name0; }
    // the party's own actions (FF Logs imports and logs in another language)
    for (const a of pull.pacts || []) {
      if (a.name0 === undefined) a.name0 = a.name;
      a.name = isAuto(a.name0) ? a.name0 : (isLatin(a.name0) || /^unknown_/i.test(a.name0)) && L10N.p && L10N.p[a.id] ? L10N.p[a.id] : actionJa(a.id, a.name0);
    }
    for (const st of pull.status) { if (st.name0 === undefined) st.name0 = st.name; st.name = statusJa(st.sid, st.name0); }
    for (const d of pull.deaths) if (d.by && pull.enemies[d.by]) d.byName = pull.enemies[d.by].name;
    delete pull._mitIdx;
    Object.defineProperty(pull, '_loc', { value: key, enumerable: false, configurable: true, writable: true });
    return pull;
  }

  // Interval index of mitigation statuses per target, built once per pull.
  // index[tgt] = [{ s, e, name, kind, src }]
  function mitIndex(pull) {
    if (pull._mitIdx) return pull._mitIdx;
    const idx = {}, open = {};
    for (const st of pull.status) {
      if (!MITIGATION.has(st.name)) continue;
      const k = st.tgt + '|' + st.sid + '|' + st.src;
      const prev = open[k];
      if (prev) { prev.e = Math.min(prev.e, st.t); delete open[k]; }
      if (st.on) {
        const iv = { s: st.t, e: st.dur && st.dur < 9000 ? st.t + st.dur * 1000 + 300 : Infinity, name: st.name, kind: MIT_INFO[st.name], src: st.src };
        (idx[st.tgt] = idx[st.tgt] || []).push(iv);
        open[k] = iv;
      }
    }
    Object.defineProperty(pull, '_mitIdx', { value: idx, enumerable: false, configurable: true });
    return idx;
  }
  // mitigations affecting a hit on `tgt` at time t: on the player, and debuffs on the (real) bosses
  function mitsAt(pull, tgt, t) {
    const idx = mitIndex(pull);
    const onPlayer = (idx[tgt] || []).filter((iv) => iv.s <= t && t < iv.e);
    const onBoss = [];
    for (const [id, e] of Object.entries(pull.enemies || {})) {
      if ((e.maxhp || 0) <= 1e6) continue;
      for (const iv of idx[id] || []) if (iv.s <= t && t < iv.e && iv.kind === 'boss') onBoss.push(Object.assign({ on: id }, iv));
    }
    const uniq = (arr) => { const seen = new Set(); return arr.filter((x) => { const k = x.name + '|' + x.src; if (seen.has(k)) return false; seen.add(k); return true; }); };
    return { player: uniq(onPlayer), boss: uniq(onBoss) };
  }

  const num = (v) => { const n = parseFloat(v); return Number.isFinite(n) ? n : null; };
  const int = (v) => { const n = parseInt(v, 10); return Number.isFinite(n) ? n : null; };
  const hex = (v) => { const n = parseInt(v, 16); return Number.isFinite(n) ? n : null; };
  const isPlayerId = (id) => !!id && id[0] === '1';
  const isNpcId = (id) => !!id && id[0] === '4';

  function parseTime(s) {
    // 2026-11-28T22:01:00.2630000+09:00 -> ms
    const m = /^(\d{4})-(\d\d)-(\d\d)T(\d\d):(\d\d):(\d\d)\.(\d{3})\d*([+-]\d\d):(\d\d)$/.exec(s);
    if (!m) return null;
    const off = (parseInt(m[8], 10) * 60 + Math.sign(parseInt(m[8], 10) || 1) * parseInt(m[9], 10)) * 60000;
    return Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6], +m[7]) - off;
  }

  function decodeDamage(h) {
    const v = parseInt(h || '0', 16) >>> 0;
    const b0 = (v >>> 24) & 0xff, b1 = (v >>> 16) & 0xff, b2 = (v >>> 8) & 0xff, b3 = v & 0xff;
    if (b2 & 0x40) return (b3 << 16) | (b0 << 8) | b1;
    return v >>> 16;
  }

  class Parser {
    constructor(opts) {
      this.opts = opts || {};
      this.onPull = this.opts.onPull || (() => {});
      this.names = {}; this.nids = {}; this.jobs = {}; this.pets = new Set(); this.owner = {};
      this.party = []; this.zone = null; this.zoneId = null;
      this.cur = null; this.armed = false; this.pulls = [];
    }
    rel(t) { return t - this.cur.t0; }
    newPull(t, raw) {
      this.cur = {
        waymarks: Object.assign({}, this.waymarks || {}), zoneId: this.zoneId, t0: t, startLocal: raw ? raw.slice(0, 19).replace('T', ' ') : '', zone: this.zone, party: this.party.slice(), pos: {}, events: [], deaths: [], casts: [], pacts: [], pcasts: [], gzones: [], gzEnds: [], pfx: [], petActs: [],
        status: [], marks: [], tethers: [], enemies: {}, end: null, endReason: null, index: this.pulls.length + 1,
      };
      // effects placed just before the pull (a pre-pull Earthly Star) carry into it
      this.cur.gzones = (this.preZones || []).filter((z) => t - z.at < 20000 && this.party.includes(z.src))
        .map((z) => ({ t: z.at - t, src: z.src, id: z.id, x: z.x, y: z.y }));
      this.preZones = [];
    }
    addPos(id, t, x, y, h, hp, mhp, sh) {
      const c = this.cur;
      if (!c || x === null || y === null) return;
      const r = t - c.t0;
      let a = c.pos[id];
      if (!a) a = c.pos[id] = [];
      const last = a[a.length - 1];
      if (last && r - last[0] < 100) {
        last[1] = x; last[2] = y;
        if (h !== null && h !== undefined) last[3] = h;
        if (hp !== null && hp !== undefined) last[4] = hp;
        if (mhp) last[5] = mhp;
        if (sh !== null && sh !== undefined) last[6] = sh;
        return;
      }
      const p = last || [0, 0, 0, 0, null, null, 0];
      a.push([r, x, y, h ?? p[3], hp ?? p[4], mhp || p[5], sh ?? p[6]]);
    }
    finish(t, reason) {
      const c = this.cur;
      if (!c) return;
      c.end = t - c.t0; c.endReason = reason;
      c.startTime = new Date(c.t0).toISOString();
      for (const id of c.party) { c.names = c.names || {}; }
      c.names = {}; c.jobs = {};
      const keep = new Set(c.party);
      for (const [id, e] of Object.entries(c.enemies)) if ((e.maxhp || 0) > 1000) keep.add(id);
      // pets of party members (fairies, summons, queens ...): who owns them and where they were
      c.pets = {};
      for (const id of Object.keys(c.pos)) {
        if (!this.pets.has(id) || !c.party.includes(this.owner[id])) continue;
        const nm = this.names[id] || '';
        if (/アーサリースター|Earthly Star/i.test(nm)) continue;   // drawn as a placed effect instead
        c.pets[id] = { owner: this.owner[id], name: nm };
        keep.add(id);
      }
      for (const id of Object.keys(c.pos)) { if (!keep.has(id)) delete c.pos[id]; }
      for (const id of [...c.party, ...Object.keys(c.enemies)]) c.names[id] = this.names[id] || id;
      for (const id of c.party) c.jobs[id] = this.jobs[id] || '?';
      this.pulls.push(c);
      this.cur = null; this.armed = false;
      this.onPull(c);
    }
    feed(line) {
      const p = line.split('|');
      const typ = p[0];
      if (typ === '00' || typ.length > 2 && typ[0] === '2' && typ !== '257' && typ !== '261' && typ !== '264') return;
      const t = parseTime(p[1]);
      if (t === null) return;
      const c = this.cur;
      if (typ === '264' && !c) {
        const gid = normHex(p[3]);
        if (GROUND_FX[gid]) {
          const who = this.pets.has(p[2]) ? this.owner[p[2]] : p[2];
          (this.preZones = (this.preZones || []).filter((z) => t - z.at < 20000)).push({ at: t, src: who, id: gid, x: num(p[6]), y: num(p[7]) });
        }
        return;
      }
      switch (typ) {
        case '01':
          this.zone = p[3]; this.zoneId = p[2]; this.armed = true;
          if (c) this.finish(t, 'zone');
          return;
        case '11': {
          const n = int(p[2]);
          if (n && n > 0) this.party = p.slice(3, 3 + n);
          return;
        }
        case '02': return;
        case '28': {
          // 28|time|Add/Delete|marker|id|name|x|y|z
          this.waymarks = this.waymarks || {};
          if (p[2] === 'Delete') delete this.waymarks[p[3]];
          else this.waymarks[p[3]] = { x: num(p[6]), y: num(p[7]) };
          if (this.cur) this.cur.waymarks = Object.assign({}, this.waymarks);
          return;
        }
        case '03': {
          const id = p[2];
          this.names[id] = p[3];
          if (p[9] && p[9] !== '0') this.nids[id] = p[9];
          if (isPlayerId(id)) this.jobs[id] = JOBS[hex(p[4])] || p[4];
          else if (isPlayerId(p[6])) { this.pets.add(id); this.owner[id] = p[6]; }
          else if (c && isNpcId(id)) {
            const mhp = int(p[12]);
            c.enemies[id] = { name: p[3], nid: p[9] || '', maxhp: mhp, added: t - c.t0 };
            this.addPos(id, t, num(p[17]), num(p[18]), num(p[20]), int(p[11]), mhp);
          }
          return;
        }
        case '04':
          if (c && c.enemies[p[2]]) c.enemies[p[2]].removed = t - c.t0;
          return;
        case '33': {
          const cmd = p[3];
          if (cmd === '40000001' || cmd === '40000006') { if (c) this.finish(t, 'reset'); this.armed = true; }
          else if (cmd === '40000005' && c) this.finish(t, 'wipe');
          else if ((cmd === '40000003' || cmd === '40000002') && c) this.finish(t, 'clear');
          return;
        }
      }
      if ((typ === '21' || typ === '22') && !this.cur && this.armed) {
        const s = p[2], tg = p[6];
        const pset = this.party;
        if ((pset.includes(s) && isNpcId(tg) && !this.pets.has(tg)) || (isNpcId(s) && !this.pets.has(s) && pset.includes(tg))) {
          this.newPull(t, p[1]);
        }
      }
      const cur = this.cur;
      if (!cur) return;
      const party = cur.party;
      switch (typ) {
        case '21': case '22': {
          const sid = p[2], tid = p[6];
          if (!this.names[sid]) this.names[sid] = p[3];
          if (p[7] && !this.names[tid]) this.names[tid] = p[7];
          const thp = int(p[24]), tmhp = int(p[25]);
          this.addPos(tid, t, num(p[30]), num(p[31]), num(p[33]), thp, tmhp);
          this.addPos(sid, t, num(p[40]), num(p[41]), num(p[43]), int(p[34]), int(p[35]));
          if (!isNpcId(sid) || this.pets.has(sid)) {
            // party actions (pets count as their owner): what was used when, damage dealt and healing done
            const who = this.pets.has(sid) ? this.owner[sid] : sid;
            if (!party.includes(who)) return;
            if (who !== sid && !isAuto(p[5]) && !(cur.petActs.length && cur.petActs[cur.petActs.length - 1].seq === p[44] && p[44])) {
              cur.petActs.push({ t: t - cur.t0, pet: sid, owner: who, id: normHex(p[4]), name: p[5], seq: p[44] || '' });
            }
            let dmg = 0, heal = 0, selfHeal = 0, crit = false;
            for (let k = 8; k < 24; k += 2) {
              const fl = p[k];
              if (!fl || fl === '0') continue;
              const f = parseInt(fl, 16), low = f & 0xff;
              if (low === 0x03) { dmg += decodeDamage(p[k + 1]); if (f & 0x2000) crit = true; }
              else if (low === 0x04) {
                // 0x8000 in the value: the effect lands on the user (e.g. a self-heal attached to an attack)
                if (parseInt(p[k + 1], 16) & 0x8000) selfHeal += decodeDamage(p[k + 1]); else heal += decodeDamage(p[k + 1]);
              }
            }
            const tgt = tid === 'E0000000' ? null : tid;
            // heals, barriers, mitigation and buffs on the map at the moment they were used (once per use)
            const aid = normHex(p[4]), fxa = PFX[aid], nm = p[5];
            const seen = () => cur.pfx.some((e) => e.seq && e.seq === p[44]);
            if (CHANNEL_FX[aid]) {
              // lasts while the user stays put: follows the user, ended by movement
              if (!cur.gzones.some((z) => z.src === who && z.id === aid && Math.abs(z.t - (t - cur.t0)) < 1500)) {
                cur.gzones.push({ t: t - cur.t0, src: who, id: aid, x: num(p[40]), y: num(p[41]), h: num(p[43]), chan: 1 });
              }
            } else if (MIT_INFO[nm] === 'boss') {
              // Reprisal / Feint / Addle: around the user (area) or on the enemy
              if (!seen()) {
                const ex = fxa ? num(p[40]) : num(p[30]), ey = fxa ? num(p[41]) : num(p[31]);
                if (ex !== null && ey !== null) cur.pfx.push({ t: t - cur.t0, src: who, id: aid, name: nm, seq: p[44] || '', x: ex, y: ey, r: fxa ? fxa[0] : 0, tgt: fxa ? null : tid, boss: 1 });
              }
            } else if (fxa && party.includes(tid) && tid !== who && !seen()) {
              // area: must reach someone other than the user (a self-only effect such as Salted Earth is not shown)
              const tx = fxa[1] ? num(p[30]) : num(p[40]), ty = fxa[1] ? num(p[31]) : num(p[41]);
              if (tx !== null && ty !== null) cur.pfx.push({ t: t - cur.t0, src: who, id: aid, name: nm, seq: p[44] || '', x: tx, y: ty, r: fxa[0] });
            } else if (!fxa && party.includes(tid) && dmg === 0 && (heal > 0 || MIT_INFO[nm] || SUPPORT_ACTIONS.has(nm)) && !isAuto(nm) && !seen()) {
              // single target (or the user's own) heal / mitigation: a small ring on that player
              cur.pfx.push({ t: t - cur.t0, src: who, id: aid, name: nm, seq: p[44] || '', x: num(p[30]), y: num(p[31]), r: 0, tgt: tid });
            }
            const endOf = GROUND_END[normHex(p[4])];
            if (endOf && !cur.gzEnds.some((e) => e.src === who && e.of === endOf && Math.abs(e.t - (t - cur.t0)) < 500)) cur.gzEnds.push({ t: t - cur.t0, src: who, of: endOf });
            const a = { t: t - cur.t0, src: who, id: p[4], name: p[5], tgt, dmg, crit: crit ? 1 : 0, seq: p[44] || '', idx: int(p[45]) };
            if (who !== sid) a.pet = 1;
            // healing: [target, amount] pairs (the target's own line for party heals, the user for self-heals)
            const heals = [];
            if (heal && tgt) heals.push([tgt, heal]);
            if (selfHeal) heals.push([sid, selfHeal]);
            if (heals.length) a.heals = heals;
            cur.pacts.push(a);
            return;
          }
          if (!cur.enemies[sid]) cur.enemies[sid] = { name: p[3], nid: this.nids[sid] || '', maxhp: int(p[35]) };
          const targetless = tid === 'E0000000' || tid === '';
          if (!targetless && !party.includes(tid)) return;
          let dmg = 0, kind = null;
          for (let k = 8; k < 24; k += 2) {
            const fl = p[k];
            if (!fl || fl === '0') continue;
            const low = parseInt(fl, 16) & 0xff;
            if (low === 0x03 || low === 0x05 || low === 0x06) { dmg += decodeDamage(p[k + 1]); kind = 'dmg'; }
            else if (low === 0x01 && !kind) kind = 'miss';
          }
          cur.events.push({
            t: t - cur.t0, src: sid, id: p[4], name: p[5], tgt: targetless ? null : tid, dmg, kind,
            hp: thp, mhp: tmhp, seq: p[44] || '', idx: int(p[45]), n: int(p[46]),
            sx: num(p[40]), sy: num(p[41]), sh: num(p[43]), tx: num(p[30]), ty: num(p[31]),
          });
          return;
        }
        case '37': case '38':
          this.addPos(p[2], t, num(p[11]), num(p[12]), num(p[14]), int(p[5]), int(p[6]), int(p[9]));
          return;
        case '39':
          this.addPos(p[2], t, num(p[10]), num(p[11]), num(p[13]), int(p[4]), int(p[5]));
          return;
        case '20':
          this.addPos(p[2], t, num(p[9]), num(p[10]), num(p[12]));
          if (party.includes(p[2])) cur.pcasts.push({ t: t - cur.t0, src: p[2], id: p[4], dur: num(p[8]) });
          if (isNpcId(p[2]) && !this.pets.has(p[2])) {
            cur.casts.push({ t: t - cur.t0, src: p[2], srcName: p[3], id: p[4], name: p[5], dur: num(p[8]),
              tgt: p[6], x: num(p[9]), y: num(p[10]), h: num(p[12]) });
          }
          return;
        case '25':
          if (party.includes(p[2])) cur.deaths.push({ t: t - cur.t0, id: p[2], by: p[4], byName: p[5] });
          return;
        case '26': case '30': {
          const name = p[3], src = p[5], tgt = p[7];
          const fromEnemy = isNpcId(src) && !this.pets.has(src);
          const sidN = normHex(p[2]);
          const keep = (party.includes(tgt) && (fromEnemy || MITIGATION.has(name) || MIT_IDS.has(sidN))) ||
            (isNpcId(tgt) && (ENEMY_SIDE_MIT.has(name) || ENEMY_MIT_IDS.has(sidN)));
          if (keep) {
            cur.status.push({ t: t - cur.t0, on: typ === '26', sid: p[2], name, dur: num(p[4]), src, tgt,
              cnt: p[9], enemy: fromEnemy });
          }
          return;
        }
        case '264': {
          // OverlayPlugin AbilityExtra: 264|time|sourceId|abilityId|sequence|dataFlag|x|y|z|heading|target
          const who = this.pets.has(p[2]) ? this.owner[p[2]] : p[2];
          const gid = normHex(p[3]);
          if (party.includes(who) && GROUND_FX[gid]) cur.gzones.push({ t: t - cur.t0, src: who, id: gid, x: num(p[6]), y: num(p[7]) });
          return;
        }
        case '27':
          cur.marks.push({ t: t - cur.t0, tgt: p[2], id: p[6] });
          return;
        case '261': {
          // OverlayPlugin CombatantMemory: 261|time|Add/Change/Remove|id|key|value|...
          if (p[2] === 'Remove') return;
          const id = p[3];
          let x = null, y = null, h = null, hp = null, mhp = null;
          for (let k = 4; k + 1 < p.length; k += 2) {
            const key = p[k], v = p[k + 1];
            if (key === 'PosX') x = num(v); else if (key === 'PosY') y = num(v);
            else if (key === 'Heading') h = num(v); else if (key === 'CurrentHP') hp = int(v);
            else if (key === 'MaxHP') mhp = int(v);
          }
          if (x === null || y === null) {
            const last = (cur.pos[id] || [])[(cur.pos[id] || []).length - 1];
            if (!last) return;
            if (x === null) x = last[1];
            if (y === null) y = last[2];
          }
          if (party.includes(id) || cur.enemies[id] || this.pets.has(id)) this.addPos(id, t, x, y, h, hp, mhp);
          return;
        }
        case '35':
          cur.tethers.push({ t: t - cur.t0, a: p[2], b: p[4], id: p[8] });
          return;
      }
    }
  }

  // ---------- Analysis ----------
  const FAIL_EXTRA = {
    '9D18': { cat: 'damageFail', label: '過剰光（光の暴走でスタック超過）' },
  };

  function fmt(ms) {
    const s = Math.max(0, ms) / 1000;
    const m = Math.floor(s / 60);
    return m + ':' + (s - m * 60).toFixed(1).padStart(4, '0');
  }

  function groupHits(events) {
    // group by ability id + sequence (AoE that hit several people share a sequence)
    const groups = [];
    const byKey = new Map();
    for (const e of events) {
      const key = e.id + '|' + (e.seq || e.t);
      let g = byKey.get(key);
      if (!g || e.t - g.t > 300) {
        g = { t: e.t, id: e.id, name: e.name, src: e.src, seq: e.seq, hits: [], sx: e.sx, sy: e.sy, sh: e.sh };
        byKey.set(key, g); groups.push(g);
      }
      if (e.tgt && !g.hits.some((h) => h.tgt === e.tgt)) g.hits.push(e);
      else if (e.tgt) { const h = g.hits.find((x) => x.tgt === e.tgt); h.dmg += e.dmg; }
    }
    return groups;
  }

  function statusAt(pull, tgt, t) {
    // active statuses on tgt at time t (from 26/30 pairs)
    const active = new Map();
    for (const s of pull.status) {
      if (s.t > t) break;
      if (s.tgt !== tgt) continue;
      const k = s.sid + '|' + s.src;
      if (s.on) active.set(k, s);
      else active.delete(k);
    }
    const out = [];
    for (const s of active.values()) {
      if (s.dur && s.dur < 9000 && s.t + s.dur * 1000 < t) continue;
      out.push(s);
    }
    return out;
  }

  function sampleAt(arr, t) {
    if (!arr || !arr.length) return null;
    let lo = 0, hi = arr.length - 1;
    if (t <= arr[0][0]) return arr[0];
    if (t >= arr[hi][0]) return arr[hi];
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (arr[m][0] <= t) lo = m; else hi = m; }
    return arr[lo];
  }

  // first time each enemy name acts (cast or ability) = start of that boss's phase
  function phaseStarts(pull) {
    const out = {};
    const see = (name, t) => { if (name && (out[name] === undefined || t < out[name])) out[name] = t; };
    for (const c of pull.casts) see(c.srcName, c.t);
    for (const e of pull.events) see((pull.names && pull.names[e.src]) || (pull.enemies[e.src] || {}).name, e.t);
    return out;
  }
  function bossAt(pull, name, t) {
    // the "real" (high HP) enemy with this name that has an HP sample before t
    let best = null;
    for (const [id, e] of Object.entries(pull.enemies)) {
      if (e.name !== name || (e.maxhp || 0) <= 1e6 || !pull.pos[id]) continue;
      const a = pull.pos[id];
      let s = null;
      for (let i = a.length - 1; i >= 0; i--) if (a[i][0] <= t) { s = a[i]; break; }
      if (s && s[4] !== null && (!best || s[0] > best.s[0])) best = { id, s };
    }
    return best ? { id: best.id, hp: best.s[4], mhp: best.s[5] || pull.enemies[best.id].maxhp } : null;
  }
  // groups where (nearly) every hit is a one-shot: candidates for "wipe by one ability"
  function wipeCandidates(pull) {
    const out = [];
    for (const g of groupHits(pull.events)) {
      const dmg = g.hits.filter((h) => h.dmg > 0);
      if (dmg.length < 2) continue;
      const leth = dmg.filter((h) => h.hp !== null && h.dmg >= h.hp);
      if (leth.length / dmg.length >= 0.8) out.push({ g, dmg, leth });
    }
    return out;
  }

  // ---------- arena shape ----------
  // Known arenas come from content data (db.arenas by zone id or zone name);
  // otherwise the shape is inferred from where the party actually stood.
  const ARENA_SIZES = [10, 12, 14, 15, 16, 18, 20, 22, 24, 25, 28, 30, 35, 40, 45, 50];
  // smallest standard size that still contains v (allowing for hitboxes), else v itself
  const snapSize = (v) => { for (const s of ARENA_SIZES) if (s >= v - 0.6 && s - v < 2.6) return s; return v; };
  const pct = (arr, p) => { if (!arr.length) return 0; const a = arr.slice().sort((x, y) => x - y); return a[Math.min(a.length - 1, Math.floor(p * a.length))]; };
  function detectArena(pull, db) {
    const known = db && db.arenas && (db.arenas[pull.zoneId] || db.arenas[pull.zone]);
    if (known) return Object.assign({ source: 'data' }, known);
    const xs = [], ys = [];
    for (const id of pull.party || []) for (const row of pull.pos[id] || []) { if (row[4] === 0) continue; xs.push(row[1]); ys.push(row[2]); }
    if (xs.length < 60) return { shape: 'circle', x: 100, y: 100, r: 20, source: 'default' };
    let cx = (pct(xs, 0.01) + pct(xs, 0.99)) / 2, cy = (pct(ys, 0.01) + pct(ys, 0.99)) / 2;
    // most arenas are centred on round numbers (e.g. 100,100)
    const snapC = (v) => (Math.abs(v - Math.round(v / 10) * 10) < 2.5 ? Math.round(v / 10) * 10 : Math.round(v));
    cx = snapC(cx); cy = snapC(cy);
    // how far the party reached in each direction (16 sectors)
    const bins = Array.from({ length: 16 }, () => []);
    const dist = [], ax = [], ay = [];
    for (let i = 0; i < xs.length; i++) {
      const dx = xs[i] - cx, dy = ys[i] - cy, d = Math.hypot(dx, dy);
      dist.push(d); ax.push(Math.abs(dx)); ay.push(Math.abs(dy));
      const k = ((Math.round(Math.atan2(dy, dx) / (Math.PI / 8)) % 16) + 16) % 16;
      bins[k].push(d);
    }
    const reach = bins.map((b) => (b.length >= 12 ? pct(b, 0.98) : null));
    const avg = (ks) => { const v = ks.map((k) => reach[k]).filter((x) => x !== null); return v.length ? v.reduce((p, q) => p + q, 0) / v.length : null; };
    const cardinal = avg([0, 4, 8, 12]), diagonal = avg([2, 6, 10, 14]);
    // a square lets you go ~1.41x farther toward the corners than toward the walls; a circle does not
    const corners = cardinal && diagonal && diagonal / cardinal > 1.18;
    if (corners) {
      const hw = snapSize(pct(ax, 0.99) + 0.6), hh = snapSize(pct(ay, 0.99) + 0.6);
      const sq = Math.abs(hw - hh) <= 2;
      return { shape: 'rect', x: cx, y: cy, hw: sq ? Math.max(hw, hh) : hw, hh: sq ? Math.max(hw, hh) : hh, source: 'auto' };
    }
    return { shape: 'circle', x: cx, y: cy, r: snapSize(pct(dist, 0.99) + 0.6), source: 'auto' };
  }
  // distance to the arena edge (<= 0 means at / beyond the wall)
  function edgeGap(arena, x, y) {
    if (arena.shape === 'rect') return Math.min(arena.hw - Math.abs(x - arena.x), arena.hh - Math.abs(y - arena.y));
    return arena.r - Math.hypot(x - arena.x, y - arena.y);
  }

  function analyze(pull, db, stats) {
    db = db || {};
    const oopsy = Object.assign({}, db.oopsy || {}, FAIL_EXTRA);
    const shapes = db.shapes || {};
    const names = pull.names, jobs = pull.jobs;
    const nm = (id) => (names[id] || id || '?');
    const role = (id) => ROLE[jobs[id]] || 'dps';
    const groups = groupHits(pull.events);
    const issues = [];
    const lastCastBefore = (t) => {
      let best = null;
      for (const c of pull.casts) { if (c.t > t) break; if (!isAuto(c.name)) best = c; }
      return best;
    };
    const phaseAt = (t) => {
      const c = lastCastBefore(t);
      return c ? c.srcName : '';
    };
    const add = (o) => { o.mech = (lastCastBefore(o.t) || {}).name || ''; o.boss = phaseAt(o.t); issues.push(o); };

    for (const g of groups) {
      const o = oopsy[g.id];
      const dmgHits = g.hits.filter((h) => h.dmg > 0 || h.kind === 'dmg');
      if (!o) continue;
      if (o.cat === 'damageFail' && dmgHits.length) {
        add({ t: g.t, sev: 'fail', type: 'gimmick', ability: g.name, id: g.id, who: dmgHits.map((h) => h.tgt), cause: '失敗判定の技が発動', facts: [`${dmgHits.length}人に被弾`],
          text: `${g.name} が発動（失敗判定）: ${dmgHits.length}人に被弾` });
      } else if (o.cat === 'damageWarn') {
        for (const h of dmgHits) add({ t: g.t, sev: 'warn', type: 'gimmick', ability: g.name, id: g.id, who: [h.tgt], cause: '避けるべき攻撃に被弾',
          text: `${nm(h.tgt)} が回避可能な ${g.name} に被弾` });
      } else if ((o.cat === 'shareWarn' || o.cat === 'shareFail') && dmgHits.length > 1) {
        add({ t: g.t, sev: o.cat === 'shareFail' ? 'fail' : 'warn', type: 'gimmick', ability: g.name, id: g.id,
          who: dmgHits.map((h) => h.tgt), cause: '1人で受ける技を複数人で受けた', facts: [`${dmgHits.length}人で受けた`], text: `${g.name} を${dmgHits.length}人で受けた（1人で受ける技）` });
      } else if (o.cat === 'soloWarn' || o.cat === 'soloFail') {
        if (dmgHits.length === 1) add({ t: g.t, sev: 'warn', type: 'gimmick', ability: g.name, id: g.id, who: [dmgHits[0].tgt], cause: '頭割りを1人で受けた',
          text: `${g.name} を${nm(dmgHits[0].tgt)}が1人で受けた（頭割り）` });
      } else if (o.cat === 'stack') {
        const n = dmgHits.length;
        if (n > 0 && n < o.need) add({ t: g.t, sev: 'fail', type: 'gimmick', ability: g.name, id: g.id,
          who: dmgHits.map((h) => h.tgt), cause: '頭割りの人数不足', facts: [`${n}/${o.need}人`], text: `${g.name} の頭割り人数不足（${n}/${o.need}人）` });
      }
    }
    const gainCats = {};
    for (const [k, v] of Object.entries(oopsy)) if (v.cat && v.cat.startsWith('gainsEffect')) gainCats[k] = v;
    for (const s of pull.status) {
      if (!s.on || !s.enemy) continue;
      const o = gainCats[s.sid];
      if (o) add({ t: s.t, sev: o.cat === 'gainsEffectFail' ? 'fail' : 'warn', type: 'gimmick', ability: s.name,
        who: [s.tgt], cause: `${s.name}が付いた`, text: `${nm(s.tgt)} に ${s.name} が付与` });
      if (s.sid === '8D1' && s.cnt === '05') add({ t: s.t, sev: 'fail', type: 'gimmick', ability: s.name,
        who: [s.tgt], cause: `${s.name}が5スタック`, text: `${nm(s.tgt)} の ${s.name} が5スタック` });
    }

    // ---- enrage assessment (signals, not names) ----
    const pstarts = phaseStarts(pull);
    const knownEnrage = db.enrage || {};
    const deadBefore = (t) => new Set(pull.deaths.filter((d) => d.t < t - 500).map((d) => d.id));
    const failBefore = (t) => issues.find((i) => i.sev === 'fail' && i.t <= t && i.t >= t - 15000);
    function assessEnrage(g) {
      const dmg = g.hits.filter((h) => h.dmg > 0);
      const ev = [];
      let score = 0;
      const srcName = (pull.enemies[g.src] || {}).name || nm(g.src);
      const castBefore = pull.casts.filter((c) => c.t <= g.t && c.t >= g.t - 20000).map((c) => c.id);
      if (knownEnrage[g.id] || castBefore.some((id) => knownEnrage[id] && pull.casts.find((c) => c.id === id && c.srcName === srcName))) {
        score += 3; ev.push('cactbot のタイムラインで時間切れ技として登録');
      }
      const cap = dmg.filter((h) => h.dmg >= 8500000 && h.dmg <= 9999999).length;
      if (dmg.length && cap / dmg.length >= 0.8) { score += 2; ev.push(`被弾した${dmg.length}人全員に約9,999,999（全滅技のダメージ上限）`); }
      const alive = pull.party.filter((id) => { const sm = sampleAt(pull.pos[id], g.t - 300); return sm && sm[4] > 0; }).length;
      const hitIds = new Set(dmg.map((h) => h.tgt));
      if (alive && dmg.length >= alive) { score += 1; ev.push(`その時点で生存していた${alive}人全員に命中`); }
      const ps = pstarts[srcName] !== undefined ? pstarts[srcName] : 0;
      const phaseT = g.t - ps;
      const tm = stats && stats.__wipeTimes ? (stats.__wipeTimes[g.id] || []) : [];
      const same = tm.filter((x) => x.pull !== pull.index && Math.abs(x.phaseT - phaseT) < 2500);
      if (same.length >= 1) { score += 2; ev.push(`他の${same.length}トライでも同じ技が、フェーズ開始 ${fmt(phaseT)} 後に発動（固定タイマー）`); }
      const fail = failBefore(g.t);
      const isFailAbility = oopsy[g.id] && /Fail/.test(oopsy[g.id].cat);
      const boss = bossAt(pull, srcName, g.t);
      const bossAlive = !boss || boss.hp > 0;
      let verdict = 'no';
      if (isFailAbility) verdict = 'fail';
      else if (fail && score < 5) verdict = 'fail';
      else if (!bossAlive) verdict = 'no';
      else if (score >= 3) verdict = 'enrage';
      const res = { verdict, score, evidence: ev, phaseT, srcName, boss: null, shortSec: null, failBy: fail || null };
      if (boss && boss.mhp) {
        const done = boss.mhp - boss.hp;
        const dps = phaseT > 5000 ? done / (phaseT / 1000) : 0;
        res.boss = { name: srcName, hp: boss.hp, mhp: boss.mhp, pct: boss.hp / boss.mhp * 100 };
        if (dps > 0) res.shortSec = boss.hp / dps;
      }
      if (verdict === 'fail' && fail) res.evidence.unshift(`直前（${fmt(fail.t)}）に失敗判定: ${fail.text}`);
      if (isFailAbility) res.evidence.unshift('失敗時にだけ発動する技');
      if (!bossAlive) res.evidence.unshift('この時点でボスのHPは0（倒した直後の攻撃で、ダメージは入っていない）');
      return res;
    }
    const enrageCache = new Map();
    const enrageOf = (g) => { if (!enrageCache.has(g)) enrageCache.set(g, assessEnrage(g)); return enrageCache.get(g); };

    // ---- deaths ----
    const hpAfter = (id, t0, t1) => {
      const a = pull.pos[id] || [];
      return a.filter((x) => x[0] > t0 && x[0] <= t1);
    };
    // a hit is "confirmed lethal" only if the target really dropped to 0 afterwards
    const confirmedLethal = (h, t) => {
      if (!(h.dmg > 0 && h.hp !== null && h.dmg >= h.hp)) return false;
      const after = hpAfter(h.tgt, t + 400, t + 3500);
      if (after.some((x) => x[4] > 0)) return false;
      return true;
    };
    const deaths = [];
    for (const d of pull.deaths) {
      // the 25 line can lag ~2s behind; use the first HP=0 sample if earlier
      const zero = hpAfter(d.id, d.t - 3500, d.t).find((x) => x[4] === 0);
      deaths.push(Object.assign({}, d, { t: zero ? zero[0] : d.t, logT: d.t }));
    }
    const lethalGroups = [];
    for (const g of groups) {
      const lethal = g.hits.filter((h) => confirmedLethal(h, g.t));
      if (!lethal.length) continue;
      lethalGroups.push({ g, lethal });
      for (const h of lethal) {
        const already = deaths.some((d) => d.id === h.tgt && Math.abs(d.t - g.t) < 4000);
        if (!already && g.t > pull.end - 20000) deaths.push({ t: g.t + 1, id: h.tgt, by: g.src, byName: nm(g.src), synthetic: true });
      }
    }
    deaths.sort((a, b) => a.t - b.t);

    const evByTgt = {};
    for (const e of pull.events) if (e.tgt) (evByTgt[e.tgt] = evByTgt[e.tgt] || []).push(e);
    const arena = detectArena(pull, db);
    const deathReports = [];
    for (const d of deaths) {
      const evs = (evByTgt[d.id] || []).filter((e) => e.t <= d.t + 80 && e.t >= d.t - 12000);
      const dmgEvs = evs.filter((e) => e.dmg > 0);
      const blowEv = dmgEvs.length && dmgEvs[dmgEvs.length - 1].t >= d.t - 2500 ? dmgEvs[dmgEvs.length - 1] : null;
      const g = blowEv ? groups.find((x) => x.id === blowEv.id && x.hits.includes(blowEv)) : null;
      const pos = pull.pos[d.id];
      const tRef = blowEv ? blowEv.t : d.t;
      const smp = sampleAt(pos, tRef - 1);
      const mhp = (blowEv && blowEv.mhp) || (smp && smp[5]) || 0;
      const hpBefore = blowEv ? blowEv.hp : (smp ? smp[4] : null);
      const shieldPct = smp ? smp[6] || 0 : 0;
      const st = statusAt(pull, d.id, tRef);
      const ma = mitsAt(pull, d.id, tRef);
      const mits = [...new Set(ma.player.map((x) => x.name))];
      const enemyMits = ma.boss.map((x) => x.name);
      const vuln = st.filter((s) => s.enemy && /被.*ダメージ(増加|上昇)/.test(s.name));
      const kb = [...evs].reverse().find((e) => e.t >= d.t - 4000 && oopsy[e.id] && oopsy[e.id].cat === 'knockback');
      const lastPos = sampleAt(pos, d.t);
      const atWall = lastPos ? edgeGap(arena, lastPos[1], lastPos[2]) <= 1.5 : false;
      let cls = 'unknown', reason = '', cause = '';
      const facts = [];
      const o = blowEv ? (oopsy[blowEv.id] || null) : null;
      const n = g ? g.hits.filter((h) => h.dmg > 0).length : 0;
      const shp = blowEv ? shapes[blowEv.id] : null;
      const raidwide = shp && shp.ct === 2 && shp.r >= 30;
      const multiNormal = stats && blowEv && stats[blowEv.id] && stats[blowEv.id].multi >= 0.5;
      const sameTwice = blowEv && !multiNormal ? dmgEvs.filter((e) => e.id === blowEv.id && e.t >= blowEv.t - 3000).length >= 2 : false;
      const isFail = o && o.cat === 'damageFail';
      const st2 = stats && blowEv ? stats[blowEv.id] : null;
      const ratio = mhp && hpBefore !== null ? hpBefore / mhp : 1;
      const pct = (x) => `${Math.round(x * 100)}%`;
      const nMit = ma.player.filter((x) => x.kind !== 'shield').length + ma.boss.length;
      const nSh = ma.player.filter((x) => x.kind === 'shield').length;
      const set = (c, k, ...f) => { cls = c; cause = k; facts.push(...f.filter(Boolean)); };
      if (!blowEv && kb) {
        if (atWall) set('gimmick', 'ノックバックで場外（壁）', `${kb.name} で飛ばされた`);
        else set('gimmick', 'ノックバック後に死亡', `${kb.name} で飛ばされた`);
      } else if (!blowEv) {
        if (atWall) set('gimmick', '場外（壁）に接触');
        else set('gimmick', '即死・ギミック処理失敗の疑い', '直前に被ダメージなし');
      } else if (isFail) {
        set('gimmick', '失敗判定の技で死亡');
      } else if (g && n >= 2 && enrageOf(g).verdict === 'enrage') {
        set('enrage', '時間切れ（全滅技）');
      } else if (g && n >= 2 && enrageOf(g).verdict === 'fail' && blowEv.dmg >= (mhp || 1) * 1.5) {
        set('gimmick', '失敗による全滅技');
      } else if (o && o.cat === 'damageWarn') {
        set('gimmick', '避けるべき攻撃に被弾');
      } else if (o && o.cat === 'stack' && n < o.need) {
        set('gimmick', '頭割りの人数不足', `${n}/${o.need}人で受けた`);
      } else if (o && (o.cat === 'shareWarn' || o.cat === 'shareFail') && n > 1) {
        set('gimmick', '1人で受ける技を複数人で受けた', `${n}人で受けた`);
      } else if (o && (o.cat === 'soloWarn') && n === 1) {
        set('gimmick', '頭割りを1人で受けた');
      } else if (sameTwice) {
        set('gimmick', '同じ攻撃を2回受けた（二重被弾）');
      } else if (mhp && blowEv.dmg >= mhp * 1.5) {
        set('gimmick', '軽減では耐えられないダメージ', `最大HPの${(blowEv.dmg / mhp).toFixed(1)}倍`, '処理ミス・位置ミスの疑い');
      } else if (n >= 5 || raidwide) {
        if (ratio < 0.8) set('heal', 'ヒール不足（全体攻撃の前にHPが減っていた）', `被弾前HP ${pct(ratio)}`);
        else {
          set('mit', '軽減不足（全体攻撃）', `被弾前HP ${pct(ratio)}`, `軽減 ${nMit}個・バリア ${nSh}個`,
            st2 && st2.mitAvg != null ? `この技を受けるときの普段の軽減は平均 ${st2.mitAvg.toFixed(1)}個` : '',
            st2 && st2.median && st2.count >= 4 ? `被ダメが普段（${Math.round(st2.median).toLocaleString()}）より ${blowEv.dmg >= st2.median ? '+' : ''}${Math.round((blowEv.dmg / st2.median - 1) * 100)}%` : '');
        }
      } else if (role(d.id) === 'tank' && n === 1 && (!st2 || st2.tankRatio >= 0.8)) {
        set('mit', '軽減不足（タンク強攻撃）', `軽減 ${nMit}個・バリア ${nSh}個`);
      } else if (mhp && blowEv.dmg > mhp * 1.05) {
        set('gimmick', '最大HPを超えるダメージ', `${n}人被弾`, '担当外・位置ミスの疑い');
      } else if (st2 && st2.nMedian >= 2 && n < st2.nMedian) {
        set('gimmick', '頭割りの人数不足の疑い', `普段 ${st2.nMedian}人 → 今回 ${n}人`);
      } else if (st2 && st2.median && st2.count >= 4 && blowEv.dmg > st2.median * 1.3) {
        set('mit', '軽減不足の疑い', `被ダメが普段（${Math.round(st2.median).toLocaleString()}）より ${Math.round((blowEv.dmg / st2.median - 1) * 100)}% 多い`);
      } else if (mhp && hpBefore !== null && blowEv.dmg < mhp * 0.98 && ratio < 0.95) {
        // ordinary damage that a full-HP player would have survived: the HP had not been topped up
        set('heal', 'ヒール不足（HPが満タンなら耐えられた）', `被弾前HP ${pct(ratio)}`,
          `ダメージ ${blowEv.dmg.toLocaleString()}（最大HPの${pct(blowEv.dmg / mhp)}）`,
          st2 && st2.median && st2.count >= 4 ? `この技の普段の被ダメ ${Math.round(st2.median).toLocaleString()}` : '');
      } else if (ratio < 0.6) {
        set('heal', 'ヒール不足（HPが低い状態で被弾）', `被弾前HP ${pct(ratio)}`);
      } else {
        set('gimmick', 'ギミックで被弾', `${n}人被弾`);
      }
      const abilityName = blowEv ? blowEv.name : (kb ? kb.name : '');
      reason = (abilityName ? `${abilityName}: ` : '') + cause + (facts.length ? `（${facts.join('、')}）` : '');
      deathReports.push({
        t: d.t, id: d.id, name: nm(d.id), job: jobs[d.id], synthetic: !!d.synthetic, cls, reason, cause, facts, ability: abilityName,
        blow: blowEv ? { name: blowEv.name, id: blowEv.id, dmg: blowEv.dmg, t: blowEv.t, hits: n } : (kb ? { name: kb.name, id: kb.id, dmg: 0, t: kb.t, hits: 0 } : null),
        hpBefore, mhp, shieldPct, mits, enemyMits: [...new Set(enemyMits)], vuln: [...new Set(vuln.map((v) => v.name))],
        recent: evs.filter((e) => e.dmg > 0 || (oopsy[e.id] && oopsy[e.id].cat === 'knockback')).slice(-8)
          .map((e) => { const m = mitsAt(pull, d.id, e.t); return { t: e.t, name: e.name, dmg: e.dmg, hp: e.hp, mhp: e.mhp, mit: m.player.map((x) => ({ name: x.name, kind: x.kind, src: x.src })), boss: m.boss.map((x) => ({ name: x.name, kind: 'boss', src: x.src })) }; }),
        mech: (lastCastBefore(d.t) || {}).name || '', boss: phaseAt(d.t),
      });
    }
    // ---- knock-on deaths: a death caused by someone else having died first ----
    // e.g. a stack taken by fewer people because a member was already dead, a heal check after the healer died,
    // or a tank buster landing on a non-tank because the tank was dead. These point back to the earlier death.
    const real = deathReports.filter((r) => !r.synthetic);
    const raisedAt = (r) => { const s = (pull.pos[r.id] || []).find((x) => x[0] > r.t + 2000 && x[4] > 0); return s ? s[0] : Infinity; };
    for (const r of real) r.raisedAt = raisedAt(r);
    const deadAt = (t, except) => real.filter((r) => r.id !== except && r.t <= t - 300 && r.raisedAt > t);
    const ROLE_JA = { tank: 'タンク', healer: 'ヒーラー', dps: 'DPS' };
    for (const r of real) {
      if (!r.blow) continue;
      const t = r.blow.t || r.t;
      const dead = deadAt(t, r.id);
      if (!dead.length) continue;
      const st2 = stats ? stats[r.blow.id] : null;
      const n = r.blow.hits || 0;
      const o = oopsy[r.blow.id];
      const need = o && o.cat === 'stack' ? o.need : (st2 && st2.nMedian >= 2 ? st2.nMedian : 0);
      let by = null, why = '';
      if (need && n < need && dead.length >= need - n
        && /頭割り|耐えられない|最大HPを超える|ギミックで被弾|軽減不足/.test(r.cause)) {
        by = dead[0]; why = `普段${need}人で受ける攻撃を${n}人で受けた（先に${dead.length}人が死亡していた）`;
      } else if (r.cls === 'heal' && dead.some((x) => role(x.id) === 'healer')) {
        by = dead.find((x) => role(x.id) === 'healer'); why = `ヒーラーの${by.name}が先に死亡していた`;
      } else if (role(r.id) !== 'tank' && st2 && st2.tankRatio >= 0.8 && dead.some((x) => role(x.id) === 'tank')) {
        by = dead.find((x) => role(x.id) === 'tank'); why = `タンクの${by.name}が先に死亡していて、普段はタンクが受ける攻撃を受けた`;
      }
      if (!by) continue;
      r.causedBy = { t: by.t, id: by.id, name: by.name, cause: by.cause, ability: by.ability, role: ROLE_JA[role(by.id)] };
      r.knockOn = true;
      // the head-count facts are replaced by the explanation; keep the rest (HP before the hit, etc.)
      r.facts = [why, why.includes(by.name) ? '' : `${r.causedBy.name}の死亡（${fmt(by.t)}）の影響`].filter(Boolean).concat(r.facts.filter((f) => !/人で受けた|普段 ?\d+人|が先に死亡/.test(f)));
      r.cause = `巻き込まれ：${r.cause.replace(/（.*）$/, '')}`;
      r.reason = (r.ability ? `${r.ability}: ` : '') + r.cause + `（${r.facts.join('、')}）`;
    }
    for (const r of deathReports) {
      if (!r.synthetic) add({ t: r.t, sev: 'death', type: r.cls, who: [r.id], ability: r.ability, cause: r.cause, facts: r.facts, text: `${r.name} 死亡: ${r.reason}`, death: r });
    }
    issues.sort((a, b) => a.t - b.t);
    // merge duplicate issue lines (same text within 300ms)
    const merged = [];
    for (const i of issues) {
      const prev = merged[merged.length - 1];
      if (prev && prev.text === i.text && i.t - prev.t < 300) continue;
      merged.push(i);
    }

    // ---- verdict ----
    const CLS_LABEL = { gimmick: 'ギミックミス', heal: 'ヒール不足', mit: '軽減不足', enrage: 'DPS不足（時間切れ）', unknown: '不明' };
    const tail = lethalGroups.filter((x) => x.g.t >= pull.end - 20000 && !isAuto(x.g.name));
    let finalBlow = null;
    for (const x of tail) if (!finalBlow || x.lethal.length >= finalBlow.lethal.length) finalBlow = x;
    const realDeaths = deathReports.filter((d) => !d.synthetic);
    const firstDeath = realDeaths[0] || null;
    let category, headline, root = null, chain = [];
    const fb = finalBlow ? finalBlow.g : null;
    const fbEnr = finalBlow && finalBlow.g.hits.filter((h) => h.dmg > 0).length >= 2 ? enrageOf(finalBlow.g) : null;
    const fbIsEnrage = !!(fbEnr && fbEnr.verdict === 'enrage');
    if (pull.endReason === 'clear') {
      category = 'clear'; headline = 'クリア';
    } else if (fbIsEnrage) {
      category = 'enrage';
      const b = fbEnr.boss;
      const tail = b ? `（ボス残りHP ${b.pct.toFixed(1)}%${fbEnr.shortSec ? `・約${fbEnr.shortSec.toFixed(1)}秒分の火力不足` : ''}）` : '';
      if (firstDeath && firstDeath.t < fb.t - 5000) {
        root = merged.find((i) => i.sev === 'death');
        headline = `${fb.name} で時間切れ全滅${tail}。${fmt(firstDeath.t)} の ${firstDeath.name} の死亡以降、火力が落ちていた可能性`;
      } else headline = `${fb.name} で時間切れ全滅${tail}`;
    } else {
      const wipeT = fb ? fb.t : pull.end;
      chain = merged.filter((i) => (i.sev === 'fail' || i.sev === 'death') && i.t >= wipeT - 30000 && i.t <= wipeT + 500);
      if (!chain.length && firstDeath) chain = merged.filter((i) => i.sev === 'death' || i.sev === 'fail').slice(0, 3);
      root = chain.find((i) => !(i.death && i.death.knockOn)) || chain[0] || null;
      // a knock-on death points back to the death that set it off, even if that was long before the wipe
      const seen = new Set();
      while (root && root.death && root.death.causedBy && !seen.has(root)) {
        seen.add(root);
        const c = root.death.causedBy;
        const prev = merged.find((i) => i.sev === 'death' && i.who && i.who[0] === c.id && Math.abs(i.t - c.t) < 50);
        if (!prev) break;
        if (!chain.includes(prev)) chain.unshift(prev);
        root = prev;
      }
      // the earliest independent problem in the chain is the cause
      const firstIndep = chain.find((i) => !(i.death && i.death.knockOn));
      if (firstIndep && root && firstIndep.t < root.t) root = firstIndep;
      chain.sort((a, b) => a.t - b.t);
      if (root) {
        category = root.sev === 'fail' ? 'gimmick' : (root.death ? root.death.cls : 'unknown');
        headline = root.sev === 'fail' ? `${root.text}` : `${root.text}`;
        if (fb && root.t < fb.t - 1000) headline += ` → ${fmt(fb.t)} ${fb.name} で全滅`;
      } else if (fb) {
        category = 'unknown'; headline = `${fb.name} で全滅`;
      } else {
        category = 'unknown'; headline = '全滅の決め手が見つかりませんでした（途中リセットの可能性）';
      }
    }
    if (root && !root.mech) root.mech = (lastCastBefore(root.t) || {}).name || '';
    // structured verdict for display: who / cause / ability / when / details / outcome
    let card;
    if (category === 'clear') card = { who: 'all', cause: 'クリア', facts: [] };
    else if (fbIsEnrage) {
      const b = fbEnr.boss;
      const f = [];
      if (b) f.push(`ボス残りHP ${b.pct.toFixed(1)}%（${Math.round(b.hp).toLocaleString()}）`);
      if (fbEnr.shortSec) f.push(`推定 約${fbEnr.shortSec.toFixed(1)}秒分の火力不足`);
      if (firstDeath && firstDeath.t < fb.t - 5000) f.push(`${fmt(firstDeath.t)} の最初の死亡以降、人数が減って火力が落ちていた可能性`);
      card = { who: 'all', cause: '時間切れ（DPS不足）', ability: fb.name, t: fb.t, facts: f,
        related: firstDeath && firstDeath.t < fb.t - 5000 ? { t: firstDeath.t, who: [firstDeath.id], cause: firstDeath.cause, ability: firstDeath.ability } : null };
    } else if (root) {
      card = { who: root.who || [], cause: root.cause || root.text, ability: root.ability || '', mech: root.mech || '', t: root.t,
        facts: (root.facts || []).slice(), outcome: fb && root.t < fb.t - 1000 ? `${fmt(fb.t)} ${fb.name} で全滅` : '' };
      if (root.death) {
        const dd = root.death;
        if (dd.blow && dd.blow.dmg && !card.facts.some((f) => f.startsWith('ダメージ'))) card.facts.unshift(`ダメージ ${dd.blow.dmg.toLocaleString()}${dd.mhp ? `（最大HP ${dd.mhp.toLocaleString()}）` : ''}`);
        const caught = deathReports.filter((x) => x.knockOn && x.causedBy && x.causedBy.id === dd.id);
        if (caught.length) {
          card.facts.push(`この死亡の影響で ${caught.map((x) => x.name).join('、')} も死亡`);
          card.knockOn = caught.map((x) => ({ t: x.t, who: [x.id], cause: x.cause, ability: x.ability }));
        }
      }
    } else if (fb) card = { who: 'all', cause: '全滅', ability: fb.name, t: fb.t, facts: [] };
    else card = { who: [], cause: '原因を特定できませんでした', facts: ['途中リセットの可能性'] };
    // furthest boss/phase reached
    return {
      category, categoryLabel: category === 'clear' ? 'クリア' : CLS_LABEL[category] || category,
      headline, card, arena, root, chain, issues: merged, deaths: deathReports,
      finalBlow: fb ? { t: fb.t, name: fb.name, id: fb.id, n: finalBlow.lethal.length, enrage: fbEnr } : null,
      lastBoss: phaseAt(pull.end), lastMech: (lastCastBefore(pull.end) || {}).name || '', duration: pull.end,
      groups,
    };
  }

  // cross-pull ability stats: median damage per hit, share of hits on tanks
  function buildStats(pulls) {
    const acc = {};
    const sizes = {}, rep = {};
    for (const p of pulls) {
      const by = {};
      for (const e of p.events) {
        if (!e.tgt || !(e.dmg > 0)) continue;
        (by[e.tgt + '|' + e.id] = by[e.tgt + '|' + e.id] || []).push(e.t);
      }
      for (const [k, ts] of Object.entries(by)) {
        const id = k.split('|')[1];
        const r = rep[id] || (rep[id] = { n: 0, m: 0 });
        for (let i = 0; i < ts.length; i++) {
          r.n++;
          if ((i > 0 && ts[i] - ts[i - 1] < 3000) || (i + 1 < ts.length && ts[i + 1] - ts[i] < 3000)) r.m++;
        }
      }
      for (const g of groupHits(p.events)) {
        const n = g.hits.filter((h) => h.dmg > 0).length;
        if (n) (sizes[g.id] = sizes[g.id] || []).push(n);
      }
      for (const e of p.events) {
        if (!e.tgt || !(e.dmg > 0)) continue;
        const a = acc[e.id] || (acc[e.id] = { d: [], tank: 0, all: 0, mitSum: 0, mitN: 0 });
        if (e.dmg < 9000000) {
          const m = mitsAt(p, e.tgt, e.t);
          a.mitSum += m.player.filter((x) => x.kind !== 'shield').length + m.boss.length; a.mitN++;
        }
        a.all++; if (ROLE[p.jobs ? p.jobs[e.tgt] : ''] === 'tank') a.tank++;
        if (e.dmg < 9000000) a.d.push(e.dmg);
      }
    }
    const out = {};
    const wt = {};
    for (const p of pulls) {
      const ps = phaseStarts(p);
      for (const c of wipeCandidates(p)) {
        const name = (p.enemies[c.g.src] || {}).name || (p.names || {})[c.g.src];
        (wt[c.g.id] = wt[c.g.id] || []).push({ pull: p.index, phaseT: c.g.t - (ps[name] || 0) });
      }
    }
    out.__wipeTimes = wt;
    for (const [k, a] of Object.entries(acc)) {
      const d = a.d.sort((x, y) => x - y);
      const sz = (sizes[k] || []).sort((x, y) => x - y);
      out[k] = { count: d.length, median: d.length ? d[d.length >> 1] : 0, tankRatio: a.all ? a.tank / a.all : 0,
        nMedian: sz.length >= 3 ? sz[sz.length >> 1] : 0, multi: rep[k] && rep[k].n >= 6 ? rep[k].m / rep[k].n : 0,
        mitAvg: a.mitN >= 4 ? a.mitSum / a.mitN : null };
    }
    return out;
  }


  // ---------- FF Logs (v2 GraphQL events) -> pull ----------
  const FFL_JOB = {
    Paladin: 'PLD', Warrior: 'WAR', DarkKnight: 'DRK', Gunbreaker: 'GNB', WhiteMage: 'WHM', Scholar: 'SCH', Astrologian: 'AST', Sage: 'SGE',
    Monk: 'MNK', Dragoon: 'DRG', Ninja: 'NIN', Samurai: 'SAM', Reaper: 'RPR', Viper: 'VPR', Bard: 'BRD', Machinist: 'MCH', Dancer: 'DNC',
    BlackMage: 'BLM', Summoner: 'SMN', RedMage: 'RDM', Pictomancer: 'PCT', BlueMage: 'BLU',
  };
  const STATUS_OFFSET = 1000000;
  /**
   * report: { code, title, startTime, zone, fights:[...], masterData:{actors, abilities} }
   * fight:  { id, name, startTime, endTime, kill, friendlyPlayers, enemyNPCs:[{id}] }
   * events: raw event objects for that fight (includeResources: true)
   */
  function fromFFLogs(report, fight, events, index) {
    const actors = {}, abil = {};
    for (const a of (report.masterData && report.masterData.actors) || []) actors[a.id] = a;
    for (const a of (report.masterData && report.masterData.abilities) || []) abil[a.gameID] = a.name;
    const P = (id) => '10' + id, N = (id) => '40' + id;
    // FF Logs lists a pseudo player for limit breaks ("Multiple Players", sub type LimitBreak): not a member
    const isLB = (id) => !!actors[id] && /limit/i.test(String(actors[id].subType || '') + String(actors[id].type || ''));
    const partyRaw = new Set((fight.friendlyPlayers || []).filter((id) => !isLB(id)));
    const lbRaw = (fight.friendlyPlayers || []).find(isLB);
    const enemyRaw = new Set((fight.enemyNPCs || []).map((x) => x.id));
    const isEnemy = (id) => enemyRaw.has(id) || (actors[id] && (actors[id].type === 'NPC' || actors[id].type === 'Boss') && !actors[id].petOwner);
    const aid = (id) => (partyRaw.has(id) ? P(id) : N(id));
    // coordinates: FF Logs stores position as game units x100 (detect, in case that ever changes)
    let big = 0, seen = 0;
    for (const e of events) { const r = e.sourceResources || e.targetResources; if (r && typeof r.x === 'number') { seen++; if (Math.abs(r.x) > 1000) big++; } if (seen > 200) break; }
    const ks = big > seen / 2 ? 0.01 : 1;
    const kf = (f) => (typeof f !== 'number' ? null : Math.abs(f) > 7 ? f / 100 : f);
    const t0 = fight.startTime;
    const pull = {
      t0: 0, startLocal: '', zone: (report.zone && report.zone.name) || fight.name || '', party: [...partyRaw].map(P), pos: {}, events: [], deaths: [],
      casts: [], status: [], marks: [], tethers: [], enemies: {}, end: fight.endTime - fight.startTime,
      endReason: fight.kill ? 'clear' : 'wipe', index: index || fight.id, names: {}, jobs: {}, waymarks: {},
      _source: 'fflogs', _fflogs: { code: report.code, fight: fight.id, title: report.title || '' },
      pacts: [],
    };
    // the party's actions (pets count for their owner) and the heals they did, for the mitigation / heal views
    const ownerOf = (id) => (partyRaw.has(id) || id === lbRaw ? id : actors[id] && partyRaw.has(actors[id].petOwner) ? actors[id].petOwner : null);
    if (lbRaw !== undefined) { pull.lb = P(lbRaw); pull.names[pull.lb] = 'リミットブレイク'; pull.jobs[pull.lb] = 'LB'; }
    const lastAct = {};
    const d = new Date(report.startTime + fight.startTime);
    const z = (n) => String(n).padStart(2, '0');
    pull.startLocal = `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())} ${z(d.getHours())}:${z(d.getMinutes())}:${z(d.getSeconds())}`;
    for (const id of partyRaw) {
      const a = actors[id] || {};
      pull.names[P(id)] = a.name || String(id);
      pull.jobs[P(id)] = FFL_JOB[a.subType] || (a.subType || '?').slice(0, 3).toUpperCase();
    }
    const addPos = (id, t, r) => {
      if (!r || typeof r.x !== 'number') return;
      const arr = pull.pos[id] || (pull.pos[id] = []);
      const shield = r.absorb && r.maxHitPoints ? Math.round(r.absorb / r.maxHitPoints * 100) : 0;
      const row = [t, Math.round(r.x * ks * 100) / 100, Math.round(r.y * ks * 100) / 100, kf(r.facing), r.hitPoints, r.maxHitPoints, shield];
      const last = arr[arr.length - 1];
      if (last && t - last[0] < 100) arr[arr.length - 1] = row; else arr.push(row);
      if (id[0] === '4') {
        const en = pull.enemies[id] || (pull.enemies[id] = { name: (actors[id.slice(2)] || {}).name || id, maxhp: 0 });
        if (r.maxHitPoints > en.maxhp) en.maxhp = r.maxHitPoints;
      }
    };
    const hex = (n) => (n >>> 0).toString(16).toUpperCase();
    const useCalc = events.some((e) => e.type === 'calculateddamage');
    const pendingCast = {};
    for (const e of events) {
      const t = e.timestamp - t0;
      const sid = e.sourceID, tid = e.targetID;
      const gid = e.abilityGameID != null ? e.abilityGameID : (e.ability && e.ability.guid);
      const gname = (e.ability && e.ability.name) || abil[gid] || '';
      const src = sid != null ? aid(sid) : null, tgt = tid != null && tid >= 0 ? aid(tid) : null;
      if (src && e.sourceResources) addPos(src, t, e.sourceResources);
      if (tgt && e.targetResources) addPos(tgt, t, e.targetResources);
      if (sid != null && isEnemy(sid) && !pull.enemies[src]) pull.enemies[src] = { name: (actors[sid] || {}).name || src, maxhp: 0 };
      switch (e.type) {
        case 'calculateddamage': case 'damage': case 'instakill': {
          if (e.type === 'damage' && useCalc && e.packetID != null) break;   // already counted via calculateddamage
          if (e.tick) break;                                                   // DoT ticks
          // the party's own damage: only to tell attacks that also heal (Holy Spirit, Abyssal Drain …) from heals
          if (sid != null && ownerOf(sid) != null && tid != null && isEnemy(tid)) {
            const a = lastAct[sid + '|' + gid];
            if (a && t - a.t <= 3000) a.dmg += (e.amount || 0) + (e.absorbed || 0);
            break;
          }
          if (sid == null || !isEnemy(sid) || (tid != null && !partyRaw.has(tid))) break;
          const tr = e.targetResources || {}, sr = e.sourceResources || {};
          const amount = e.type === 'instakill' ? (tr.maxHitPoints || 0) : (e.hitType === 0 ? 0 : (e.amount || 0) + (e.absorbed || 0));
          pull.events.push({ t, src, id: hex(gid), name: gname, tgt, dmg: amount, kind: amount ? 'dmg' : 'miss',
            hp: tr.hitPoints != null ? tr.hitPoints : null, mhp: tr.maxHitPoints || null, seq: e.packetID != null ? String(e.packetID) : '',
            idx: null, n: null, sx: sr.x != null ? sr.x * ks : null, sy: sr.y != null ? sr.y * ks : null, sh: kf(sr.facing),
            tx: tr.x != null ? tr.x * ks : null, ty: tr.y != null ? tr.y * ks : null });
          break;
        }
        case 'begincast':
          if (sid != null && isEnemy(sid)) {
            const r = e.sourceResources || {};
            const c = { t, src, srcName: (actors[sid] || {}).name || '', id: hex(gid), name: gname, dur: e.duration ? e.duration / 1000 : 0,
              tgt: tgt || '', x: r.x != null ? r.x * ks : null, y: r.y != null ? r.y * ks : null, h: kf(r.facing) };
            if (c.x === null) { const a = pull.pos[src]; const l = a && a[a.length - 1]; if (l) { c.x = l[1]; c.y = l[2]; c.h = l[3]; } }
            pull.casts.push(c); pendingCast[src + '|' + gid] = c;
          }
          break;
        case 'cast': {
          const c = pendingCast[src + '|' + gid];
          if (c && !c.dur) c.dur = Math.max(0, (t - c.t) / 1000);
          delete pendingCast[src + '|' + gid];
          const own = sid != null ? ownerOf(sid) : null;
          if (own != null && gid != null) {
            const a = { t, src: P(own), id: hex(gid), name: gname, tgt: tgt || '', dmg: 0, crit: false, seq: '', idx: 0, heals: [], pet: own !== sid };
            pull.pacts.push(a); lastAct[sid + '|' + gid] = a;
          }
          break;
        }
        case 'heal': {
          if (e.tick || sid == null || tid == null || !partyRaw.has(tid)) break;            // HoT ticks are not an action's heal
          const own = ownerOf(sid);
          if (own == null || gid == null) break;
          let a = lastAct[sid + '|' + gid];
          // a heal with no cast of its own just before it (procs, Kardia, a pet's follow-up) counts as a use by itself
          if (!a || t - a.t > 3000) { a = { t, src: P(own), id: hex(gid), name: gname, tgt: P(tid), dmg: 0, crit: false, seq: '', idx: 0, heals: [], pet: own !== sid }; pull.pacts.push(a); lastAct[sid + '|' + gid] = a; }
          a.heals.push([P(tid), (e.amount || 0) + (e.overheal || 0)]);
          break;
        }
        case 'death':
          if (tid != null && partyRaw.has(tid)) pull.deaths.push({ t, id: P(tid), by: src || '', byName: src ? ((actors[sid] || {}).name || '') : '' });
          break;
        case 'applybuff': case 'applydebuff': case 'refreshbuff': case 'refreshdebuff':
        case 'removebuff': case 'removedebuff': case 'applybuffstack': case 'applydebuffstack': {
          if (gid == null || tgt == null) break;
          const on = !/^remove/.test(e.type);
          const statusId = gid >= STATUS_OFFSET ? gid - STATUS_OFFSET : gid;
          const enemySrc = sid != null && isEnemy(sid);
          const sh = hex(statusId);
          const keep = (partyRaw.has(tid) && (enemySrc || MITIGATION.has(gname) || MIT_IDS.has(sh))) || (isEnemy(tid) && (ENEMY_SIDE_MIT.has(gname) || ENEMY_MIT_IDS.has(sh)));
          if (!keep) break;
          pull.status.push({ t, on, sid: hex(statusId), name: gname, dur: e.duration ? e.duration / 1000 : null, src: src || '', tgt,
            cnt: e.stack != null ? String(e.stack).padStart(2, '0') : '00', enemy: enemySrc });
          break;
        }
        case 'headmarker':
          if (tgt) pull.marks.push({ t, tgt, id: hex(e.markerID || 0).padStart(4, '0') });
          break;
        case 'tether':
          if (src && tgt) pull.tethers.push({ t, a: src, b: tgt, id: hex(e.tetherID || 0) });
          break;
      }
    }
    for (const [id, e] of Object.entries(pull.enemies)) pull.names[id] = e.name;
    pull.events.sort((a, b) => a.t - b.t); pull.status.sort((a, b) => a.t - b.t); pull.casts.sort((a, b) => a.t - b.t);
    pull.pacts.sort((a, b) => a.t - b.t);
    return pull;
  }

  // ground-placed party heals and mitigation (position from OverlayPlugin line 264); radii as of patch 6.4
  const GROUND_FX = {
    BC: { name: '野戦治療の陣', r: 15, dur: 15000 },
    DF1: { name: 'アサイラム', r: 15, dur: 24000 },
    '1D0F': { name: 'アーサリースター', r: 20, dur: 20000, mature: 10000 },
    '6506': { name: 'リタージー・オブ・ベル', r: 20, dur: 20000 },
  };
  // effects that last while the user stays put (they end when the user moves): drawn following the user
  const CHANNEL_FX = {
    '1CD9': { name: 'パッセージ・オブ・アームズ', r: 8, cone: 120, back: true, max: 18000 },
    E1D: { name: '運命の輪', r: 30, max: 18000 },
  };
  // status names whose area is that of a differently named action (member copies are rebuilt from statuses)
  const STATUS_AREA = { 怒濤の計: 30, 鼓舞: 20, 'ニュートラルセクト［バリア］': 20, セラフィックヴェール: 30, 'テンパランス：効果': 30 };
  // actions shown on their target even though they are not in the mitigation list (no heal number of their own)
  const SUPPORT_ACTIONS = new Set(['テンパランス', 'インターベンション', 'かばう', 'ナイトの加護', 'オブレーション', 'ブラックナイト', 'ハート・オブ・コランダム',
    'ハート・オブ・ストーン', 'ブラッドウィップ', 'アクアヴェール', 'エクザルテーション', 'ハイマ', 'タウロコレ', 'クラーシス', 'ディヴァインベニゾン',
    'アスペクト・ベネフィク', 'エウクラシア・ディアグノシス', 'セラフィックヴェール', 'Rampart', 'Intervention']);
  // actions that end a placed effect early (Earthly Star detonations, the bell's last ring)
  const GROUND_END = { '2084': '1D0F', '1D10': '1D0F', '1D11': '1D0F', '6508': '6506' };

  // Fill in the replay extras for pulls recorded before they existed (replays saved on a phone, logs from before
  // OverlayPlugin): green rings come from the party's recorded actions and positions; placed effects without a
  // recorded position are estimated (marked est) from where the people it affected were standing.
  function backfill(pull) {
    if (pull._bf) return pull;
    const acts = pull.pacts || [];
    const posOf = (id, t) => { const s = sampleAt(pull.pos[id], t); return s ? { x: s[1], y: s[2] } : null; };
    const centroid = (ids, t) => {
      const ps = ids.map((id) => posOf(id, t)).filter(Boolean);
      return ps.length ? { x: ps.reduce((n, q) => n + q.x, 0) / ps.length, y: ps.reduce((n, q) => n + q.y, 0) / ps.length } : null;
    };
    // one entry per use of an action (an AoE writes one line per target)
    const uses = new Map();
    for (const a of acts) {
      const key = a.seq || a.src + '@' + a.t + a.id;
      let u = uses.get(key);
      if (!u) { u = { a, first: null, tg: new Set(), heal: false }; uses.set(key, u); }
      if (a.tgt) { u.tg.add(a.tgt); if (!u.first || a.idx === 0) u.first = a.tgt; }
      if (a.heals && a.heals.length) u.heal = true;
    }
    if (!pull.pfx || (!pull.pfx.length && acts.length)) {
      pull.pfx = [];
      for (const u of uses.values()) {
        const a = u.a, id = normHex(a.id), fx = PFX[id];
        if (CHANNEL_FX[id]) {
          const c = posOf(a.src, a.t), s0 = sampleAt(pull.pos[a.src], a.t);
          if (c && !(pull.gzones || []).some((z) => z.src === a.src && z.id === id && Math.abs(z.t - a.t) < 1500)) (pull.gzones = pull.gzones || []).push({ t: a.t, src: a.src, id, x: c.x, y: c.y, h: s0 ? s0[3] : 0, chan: 1 });
          continue;
        }
        if (MIT_INFO[a.name] === 'boss') {
          const c = fx ? posOf(a.src, a.t) : (u.first ? posOf(u.first, a.t) : null);
          if (c) pull.pfx.push({ t: a.t, src: a.src, id, name: a.name, seq: a.seq || '', x: c.x, y: c.y, r: fx ? fx[0] : 0, tgt: fx ? null : u.first, boss: 1 });
          continue;
        }
        if (fx) {
          const others = [...u.tg].filter((x) => x !== a.src && pull.party.includes(x));
          if (!others.length) continue;
          const c = posOf(fx[1] ? (pull.party.includes(u.first) ? u.first : others[0]) : a.src, a.t);
          if (c) pull.pfx.push({ t: a.t, src: a.src, id, name: a.name, seq: a.seq || '', x: c.x, y: c.y, r: fx[0] });
          continue;
        }
        const tg = u.first;
        if (tg && pull.party.includes(tg) && !(a.dmg > 0) && (u.heal || MIT_INFO[a.name] || SUPPORT_ACTIONS.has(a.name)) && !isAuto(a.name)) {
          const c = posOf(tg, a.t);
          if (c) pull.pfx.push({ t: a.t, src: a.src, id, name: a.name, seq: a.seq || '', x: c.x, y: c.y, r: 0, tgt: tg });
        }
      }
      // without the actions (a member's copy of a share): rebuild from buff records — one ring per
      // party mitigation / shield that one person gave to several people at once
      if (!acts.length) {
        const groups = [];
        for (const st of pull.status) {
          if (!st.on || st.enemy || !pull.party.includes(st.src)) continue;
          const kind = MIT_INFO[st.name];
          if (kind !== 'party' && kind !== 'shield') continue;
          const base = st.name.replace(/：効果$|［バリア］$/, '');
          // placed effects (Sacred Soil ...) are rebuilt as placed circles below, not as rings
          if (Object.values(GROUND_FX).some((f) => f.name === base) || /Sacred Soil/.test(st.name)) continue;
          const r = STATUS_AREA[st.name] || PFX_NAMES[base] || PFX_NAMES[st.name] || 0;
          // one use = the same giver and effect within a few seconds (people who walk in later get it later)
          let g = groups.find((x) => x.src === st.src && x.base === base && st.t - x.t < 5000);
          if (!g) { g = { t: st.t, src: st.src, base, r, tg: new Set() }; groups.push(g); }
          g.tg.add(st.tgt);
        }
        for (const g of groups) {
          const chanId = Object.keys(CHANNEL_FX).find((k) => CHANNEL_FX[k].name === g.base);
          if (chanId) {
            const c = posOf(g.src, g.t), s0 = sampleAt(pull.pos[g.src], g.t);
            if (c) (pull.gzones = pull.gzones || []).push({ t: g.t, src: g.src, id: chanId, x: c.x, y: c.y, h: s0 ? s0[3] : 0, chan: 1, est: 1 });
            continue;
          }
          // given to three or more people at once but with no known range: an area effect of the usual 20y
          if (!g.r && g.tg.size >= 3) g.r = 20;
          if (g.tg.size >= 2 && g.r) {
            const c = posOf(g.src, g.t);
            if (c) pull.pfx.push({ t: g.t, src: g.src, id: '', name: g.base, seq: '', x: c.x, y: c.y, r: g.r });
          } else {
            for (const tg of g.tg) { const c = posOf(tg, g.t); if (c) pull.pfx.push({ t: g.t, src: g.src, id: '', name: g.base, seq: '', x: c.x, y: c.y, r: 0, tgt: tg }); }
          }
        }
        // debuffs the party put on the enemy (Reprisal, Feint, Addle)
        const bossDone = [];
        for (const st of pull.status) {
          if (!st.on || !pull.party.includes(st.src) || MIT_INFO[st.name] !== 'boss') continue;
          if (bossDone.some((x) => x.src === st.src && x.name === st.name && st.t - x.t < 3000)) continue;
          bossDone.push({ src: st.src, name: st.name, t: st.t });
          const c = posOf(st.tgt, st.t);
          if (c) pull.pfx.push({ t: st.t, src: st.src, id: '', name: st.name, seq: '', x: c.x, y: c.y, r: 0, tgt: st.tgt, boss: 1 });
        }
      }
      pull.pfx.sort((x, y) => x.t - y.t);
    }
    if (!pull.gzEnds) {
      pull.gzEnds = [];
      for (const u of uses.values()) { const of = GROUND_END[normHex(u.a.id)]; if (of) pull.gzEnds.push({ t: u.a.t, src: u.a.src, of }); }
    }
    if (!pull.gzones) pull.gzones = [];
    if (!acts.length && !pull.gzones.some((z) => !z.chan)) {
      const soil = pull.status.filter((st) => st.on && /野戦治療の陣：効果|Sacred Soil/.test(st.name) && pull.party.includes(st.src));
      for (const st of soil) {
        if (pull.gzones.some((z) => z.src === st.src && z.id === 'BC' && st.t - z.t < 18000)) continue;
        const ids = [...new Set(soil.filter((x) => x.src === st.src && x.t >= st.t && x.t <= st.t + 3000).map((x) => x.tgt))];
        const c = centroid(ids, st.t + 500) || posOf(st.src, st.t);
        if (c) pull.gzones.push({ t: st.t, src: st.src, id: 'BC', x: c.x, y: c.y, est: 1 });
      }
    }
    for (const u of uses.values()) {
      const a = u.a, id = normHex(a.id);
      if (!GROUND_FX[id] || pull.gzones.some((z) => z.src === a.src && z.id === id && Math.abs(z.t - a.t) < 1500)) continue;
      let c = null;
      if (id === 'BC') {
        const hit = pull.status.filter((st) => st.on && /野戦治療の陣：効果|Sacred Soil/.test(st.name) && st.t >= a.t - 200 && st.t <= a.t + 3000).map((st) => st.tgt);
        c = centroid([...new Set(hit)], a.t + 500);
      } else if (id === '1D0F') {
        const end = pull.gzEnds.find((e) => e.src === a.src && e.of === id && e.t > a.t + 500);
        if (end) {
          const healed = acts.filter((x) => x.src === a.src && Math.abs(x.t - end.t) < 300 && x.heals).flatMap((x) => x.heals.map((h) => h[0]));
          c = centroid([...new Set(healed)].filter((x) => pull.party.includes(x)), end.t);
        }
      }
      if (!c) c = posOf(a.src, a.t);
      if (c) pull.gzones.push({ t: a.t, src: a.src, id, x: c.x, y: c.y, est: 1 });
    }
    Object.defineProperty(pull, '_bf', { value: true, enumerable: false, configurable: true, writable: true });
    return pull;
  }

  // ---------- rotation: GCD uptime and which actions were used when ----------
  // table: data/pactions.json {id hex: [name, isGcd, cast100ms, recast100ms]}
  // ---- mitigation and healing the party used (the 軽減・ヒール view) ----
  // Unlike the full rotation (host only), this list is shared with everyone (pull.psup in shared copies).
  // An action counts when it healed someone (attacks that also heal included), or is a mitigation / barrier /
  // regen / enemy-debuff action by name.
  const SUP_NAMES = new Set([
    // tanks
    'ランパート', 'リプライザル', 'アームズレングス', 'センチネル', 'ガーディアン', 'ホーリーシェルトロン', 'シェルトロン', 'ナイトの堅守', 'インターベンション',
    'かばう', 'ディヴァインヴェール', 'パッセージ・オブ・アームズ', 'インビンシブル', 'ブルワーク', 'ヴェンジェンス', 'ダムネーション', '原初の血気',
    '原初の猛り', '原初の直感', 'スリル・オブ・バトル', 'ホルムギャング', 'シェイクオフ', 'シャドウウォール', 'シャドウヴィジル', 'ダークマインド',
    'ブラックナイト', 'オブレーション', 'リビングデッド', 'ダークミッショナリー', 'カモフラージュ', 'ネビュラ', 'グレートネビュラ',
    'ハート・オブ・ストーン', 'ハート・オブ・コランダム', 'ボーライド', 'ハート・オブ・ライト', 'オーロラ',
    // healers
    'テンパランス', 'アクアヴェール', 'ディヴァインベニゾン', 'ディヴァインカレス', 'リタージー・オブ・ベル', 'アサイラム', 'プレナリーインダルジェンス',
    'リジェネ', 'メディカラ', '野戦治療の陣', '展開戦術', '疾風怒濤の計', '生命回生法', '秘策', '光の囁き', 'フェイイルミネーション',
    'セラフィックイルミネーション', 'セラフィックヴェール', 'エーテルパクト', 'サモン・セラフィム', 'ニュートラルセクト', '星天交差', '天星交差',
    'アーサリースター', 'マクロコスモス', 'ミクロコスモス', '運命の輪', 'ホロスコープ', 'アスペクト・ベネフィク', '太陽神のサンサイン', 'シナストリー',
    'ケーラコレ', 'ホーリズム', 'パンハイマ', 'ハイマ', 'タウロコレ', 'クラーシス', 'ソーテリア', 'フィジス', 'フィジスII', 'ゾーエ',
    'エウクラシア・プログノシス', 'エウクラシア・プログノシスII', 'エウクラシア・ディアグノシス', 'フィロソフィア', 'リゾーマタ', 'カルディア',
    // DPS
    '牽制', 'アドル', 'ディスマントル', 'トルバドゥール', '守りのサンバ', 'タクティシャン', 'マジックバリア', 'テンペラコート', 'テンペラグラッサ',
    'ラディアントイージス', 'インプロビゼーション', 'インプロビゼーション・フィニッシュ', '内丹', 'ブラッドバス', '地神のミンネ', '癒しのワルツ',
    // personal mitigation / barriers of DPS, heal-up buffs
    'テンペラコート', 'マバリア', 'マントラ', 'リドルオブアース', '心眼', '天眼通', '空蝉の術', 'アルケインクレスト', 'セラフィズム',
    'ディヴァインベニゾン', 'エクザルテーション', 'ブラックナイト', 'オブレーション', 'ハート・オブ・コランダム', 'ハート・オブ・ストーン',
    'インターベンション', 'かばう', 'ブルワーク', 'アクアヴェール', 'タウロコレ', 'ペプシス', 'アポカタスタシス',
    // limit breaks
    'シールドウォール', 'エクストリームガード', 'ラストバスティオン', 'ランドウェイカー', 'ダークフォース', 'ガンメタルソウル', 'ヒーリングウィンド', '大地の息吹', '生命の鼓動',
    'Shield Wall', 'Stronghold', 'Last Bastion', 'Land Waker', 'Dark Force', 'Gunmetal Soul', 'Healing Wind', 'Breath of the Earth', 'Pulse of Life',
    'Tempera Coat', 'Manaward', 'Mantra', 'Riddle of Earth', 'Third Eye', 'Tengentsu', 'Shade Shift', 'Arcane Crest', 'Seraphism',
    'Divine Benison', 'Exaltation', 'The Blackest Night', 'Oblation', 'Heart of Corundum', 'Heart of Stone', 'Aquaveil', 'Taurochole',
    // English client
    'Rampart', 'Reprisal', "Arm's Length", 'Sentinel', 'Guardian', 'Holy Sheltron', 'Sheltron', 'Intervention', 'Cover', 'Divine Veil',
    'Passage of Arms', 'Hallowed Ground', 'Bulwark', 'Vengeance', 'Damnation', 'Bloodwhetting', 'Nascent Flash', 'Raw Intuition',
    'Thrill of Battle', 'Holmgang', 'Shake It Off', 'Shadow Wall', 'Shadowed Vigil', 'Dark Mind', 'The Blackest Night', 'Oblation',
    'Living Dead', 'Dark Missionary', 'Camouflage', 'Nebula', 'Great Nebula', 'Heart of Stone', 'Heart of Corundum', 'Superbolide',
    'Heart of Light', 'Aurora', 'Temperance', 'Aquaveil', 'Divine Benison', 'Divine Caress', 'Liturgy of the Bell', 'Asylum',
    'Plenary Indulgence', 'Regen', 'Sacred Soil', 'Deployment Tactics', 'Expedient', 'Protraction', 'Recitation', 'Whispering Dawn',
    'Fey Illumination', 'Seraphic Illumination', 'Seraphic Veil', 'Fey Union', 'Summon Seraph', 'Neutral Sect', 'Exaltation',
    'Celestial Intersection', 'Earthly Star', 'Macrocosmos', 'Microcosmos', 'Collective Unconscious', 'Horoscope', 'Aspected Benefic', 'Sun Sign',
    'Synastry', 'Kerachole', 'Holos', 'Panhaima', 'Haima', 'Taurochole', 'Krasis', 'Soteria', 'Physis', 'Physis II', 'Zoe',
    'Eukrasian Prognosis', 'Eukrasian Prognosis II', 'Eukrasian Diagnosis', 'Philosophia', 'Rhizomata', 'Kardia',
    'Feint', 'Addle', 'Dismantle', 'Troubadour', 'Shield Samba', 'Tactician', 'Magick Barrier', 'Tempera Coat', 'Tempera Grassa',
    'Radiant Aegis', 'Improvisation', 'Improvised Finish', 'Second Wind', 'Bloodbath', "Nature's Minne", 'Curing Waltz',
  ]);
  // heals that work over time or later (no heal number when used)
  const SUP_HEAL = new Set(['マクロコスモス', 'Macrocosmos', 'ミクロコスモス', 'Microcosmos', 'リタージー・オブ・ベル', 'Liturgy of the Bell', 'マントラ', 'セラフィズム', 'クラーシス', 'ゾーエ', '地神のミンネ', 'Mantra', 'Seraphism', 'Krasis', 'Zoe', "Nature's Minne",
    'リジェネ', 'メディカラ', '光の囁き', 'アサイラム', 'アーサリースター', 'リタージー・オブ・ベル', 'マクロコスモス',
    'ホロスコープ', 'アスペクト・ベネフィク', 'フィジス', 'フィジスII', 'オーロラ', 'エーテルパクト', 'シナストリー', 'カルディア', 'フィロソフィア',
    'Regen', 'Whispering Dawn', 'Asylum', 'Earthly Star', 'Liturgy of the Bell', 'Macrocosmos', 'Horoscope', 'Aspected Benefic',
    'Physis', 'Physis II', 'Aurora', 'Fey Union', 'Synastry', 'Kardia', 'Philosophia']);
  // a pet's automatic heal every few seconds: too frequent to be useful in the list
  const SUP_SKIP = new Set(['光の癒し', 'Embrace']);
  // [{ t, src, id, name, kind: heal|mit|boss, heal, h: [[target, amount]], n: targets, atk: 1 when it also dealt damage, pet }]
  function supportUses(pull) {
    if (!(pull.pacts && pull.pacts.length)) return pull.psup || [];
    const uses = [], byKey = new Map();
    for (const a of pull.pacts) {
      if (!(pull.party.includes(a.src) || (pull.lb && a.src === pull.lb)) || isAuto(a.name) || SUP_SKIP.has(a.name)) continue;
      const key = a.seq ? a.src + '#' + a.seq : a.src + '@' + a.t + '|' + a.id;
      let u = byKey.get(key);
      if (!u) {
        u = { t: a.t, src: a.src, id: normHex(a.id), name: a.name, heal: 0, h: {}, tg: new Set(), dmg: 0, pet: a.pet ? 1 : 0 };
        byKey.set(key, u); uses.push(u);
      }
      u.dmg += a.dmg || 0;
      if (a.tgt && pull.party.includes(a.tgt)) u.tg.add(a.tgt);
      for (const [tg, v] of a.heals || []) { u.heal += v; u.h[tg] = (u.h[tg] || 0) + v; }
    }
    const out = [];
    for (const u of uses) {
      const m = MIT_INFO[u.name];
      const listed = m || SUP_NAMES.has(u.name) || SUPPORT_ACTIONS.has(u.name) || GROUND_FX[u.id] || CHANNEL_FX[u.id];
      if (!(u.heal > 0) && !listed) continue;
      const kind = m === 'boss' ? 'boss' : u.heal > 0 || SUP_HEAL.has(u.name) ? 'heal' : 'mit';
      const e = { t: u.t, src: u.src, id: u.id, name: u.name, kind, heal: u.heal, h: Object.entries(u.h), n: u.tg.size };
      if (u.dmg > 0) e.atk = 1;
      if (u.pet) e.pet = 1;
      out.push(e);
    }
    return out.sort((x, y) => x.t - y.t);
  }

  // ---- layout matching for random mechanics ----
  // the arena's symmetries: rotations by 45° (k) and the mirror image (m), about the arena centre
  const D8 = [];
  for (let k = 0; k < 8; k++) for (const m of [false, true]) D8.push({ k, m });
  function xform(g, c, x, y) {
    let dx = x - c.x;
    const dy = y - c.y;
    if (g.m) dx = -dx;
    const a = g.k * Math.PI / 4, cs = Math.cos(a), sn = Math.sin(a);
    return [c.x + dx * cs - dy * sn, c.y + dx * sn + dy * cs];
  }
  const DIRECTIONAL = new Set([3, 13, 4, 12, 8, 11]);
  // enemies are told apart by a short hash of their name (records carry no free text)
  function nameHash(str) {
    let x = 0x811c9dc5;
    for (const ch of String(str || '')) { x ^= ch.codePointAt(0); x = Math.imul(x, 0x01000193) >>> 0; }
    return x.toString(16).toUpperCase().padStart(8, '0');
  }
  // where enemy AoEs went off, casts were aimed and adds stood, from 10 s before to 1 s after the moment T
  const LAYOUT_BEFORE = 10000;
  function layoutAt(pull, an, T, shapes) {
    const items = [];
    const ahead = (x, y, h) => [x + Math.sin(h) * 5, y + Math.cos(h) * 5];
    for (const g of an.groups) {
      const rt = g.t - T;
      if (rt < -LAYOUT_BEFORE || rt > 1000 || g.sx === null || g.sx === undefined || isAuto(g.name)) continue;
      const sh = shapes && shapes[g.id];
      if (sh && (sh.ct === 2 || sh.ct === 5) && sh.r >= 30) continue;
      // circles dropped on players follow where the players stood: a result, not part of the layout
      if (sh && (sh.ct === 2 || sh.ct === 5) && g.hits.length && !g.hits.every((h) => Math.hypot(h.tx - g.sx, h.ty - g.sy) <= sh.r + 1.5)) continue;
      const cx = g.sx, cy = g.sy;
      const pts = [[cx, cy]];
      if (sh && DIRECTIONAL.has(sh.ct) && g.sh !== null && g.sh !== undefined) pts.push(ahead(cx, cy, g.sh));
      items.push({ id: 'g' + g.id, rt, pts });
    }
    for (const c of pull.casts) {
      const rt = c.t - T;
      if (rt < -LAYOUT_BEFORE || rt > 1000 || c.x === null || c.x === undefined || isAuto(c.name)) continue;
      const pts = [[c.x, c.y]];
      if (c.h !== null && c.h !== undefined) pts.push(ahead(c.x, c.y, c.h));
      items.push({ id: 'c' + c.id, rt, pts });
    }
    for (const [id, e] of Object.entries(pull.enemies || {})) {
      if ((e.maxhp || 0) <= 1000 || !pull.pos[id]) continue;
      const sm = sampleAt(pull.pos[id], T);
      if (!sm || Math.abs(sm[0] - T) > 3000 || sm[4] === 0) continue;
      items.push({ id: 'e' + nameHash(e.name), rt: 0, pts: [[sm[1], sm[2]]] });
    }
    return items;
  }
  // how far apart two layouts are (mean, in yalms) when B is turned by g; an item with no counterpart counts 12
  function layoutCost(A, B, g, c) {
    if (!A.length) return 0;
    let sum = 0;
    for (const a of A) {
      let best = 12;
      for (const b of B) {
        if (b.id !== a.id || Math.abs(b.rt - a.rt) > 1500 || b.pts.length !== a.pts.length) continue;
        let d = 0;
        for (let q = 0; q < a.pts.length; q++) {
          const [x, y] = xform(g, c, b.pts[q][0], b.pts[q][1]);
          d += Math.hypot(x - a.pts[q][0], y - a.pts[q][1]);
        }
        d /= a.pts.length;
        if (d < best) best = d;
      }
      sum += best;
    }
    return sum / A.length;
  }
  // the turn that fits best (no turn when it fits about as well); spread = how much the choice mattered
  function bestXform(A, B, c) {
    const costs = D8.map((g) => layoutCost(A, B, g, c));
    let bi = 0;
    costs.forEach((v, i) => { if (v < costs[bi] - 1e-6) bi = i; });
    if (costs[0] <= costs[bi] + 0.3) bi = 0;
    return { g: D8[bi], cost: costs[bi], spread: Math.max(...costs) - costs[bi] };
  }
  // is (x, y) inside an AoE that should be avoided and went off in this pull around T?
  function inShape(sh, cx, cy, h, x, y) {
    const dx = x - cx, dy = y - cy, d = Math.hypot(dx, dy);
    if (sh.ct === 2 || sh.ct === 5 || sh.ct === 7) return d <= sh.r;
    if (sh.ct === 10) return d <= sh.r && d >= (sh.inner || Math.max(3, sh.r * 0.3));
    const vx = Math.sin(h), vy = Math.cos(h), along = dx * vx + dy * vy, perp = Math.abs(dx * vy - dy * vx);
    if (sh.ct === 3 || sh.ct === 13) return d <= sh.r && Math.acos(Math.max(-1, Math.min(1, along / (d || 1)))) * 180 / Math.PI <= (sh.fan || 60) / 2 + 2;
    if (sh.ct === 4 || sh.ct === 12 || sh.ct === 8) return along >= 0 && along <= sh.r && perp <= (sh.w || 4) / 2;
    if (sh.ct === 11) { const w = (sh.w || 5) / 2; return (Math.abs(along) <= sh.r && perp <= w) || (perp <= sh.r && Math.abs(along) <= w); }
    return false;
  }
  function hitByAvoidable(an, T, x, y, o) {
    for (const g of an.groups) {
      if (Math.abs(g.t - T) > 700 || !o.avoidable(g.id) || g.sx === null || g.sx === undefined) continue;
      const sh = o.shapes && o.shapes[g.id];
      if (!sh || !sh.r) continue;
      let cx = g.sx, cy = g.sy;
      if ((sh.ct === 2 || sh.ct === 5) && g.hits.length && !g.hits.every((h) => Math.hypot(h.tx - g.sx, h.ty - g.sy) <= sh.r + 1.5)) {
        const h0 = g.hits.find((h) => h.idx === 0) || g.hits[0]; cx = h0.tx; cy = h0.ty;
      }
      if (inShape(sh, cx, cy, g.sh || 0, x, y)) return true;
    }
    return false;
  }


  // ---- how well the party's mitigation fitted each enemy attack (軽減・ヒール view) ----
  // Damage reduction of mitigation statuses, [physical %, magical %] (rough, Dawntrail). Unique damage (dt 3)
  // takes the smaller of the two. Barriers are read from the HP bar (% of max HP), not from this table.
  const MIT_PCT = {};
  const setPct = (names, ph, mg) => names.forEach((n) => (MIT_PCT[n] = [ph, mg === undefined ? ph : mg]));
  setPct(['野戦治療の陣：効果', '怒濤の計', '運命の輪', 'サンサイン', 'テンパランス：効果', 'ケーラコレ', 'ホーリズム', 'リプライザル', 'ディスマントル',
    'Sacred Soil', 'Desperate Measures', 'Collective Unconscious', 'Sun Sign', 'Temperance', 'Kerachole', 'Holos', 'Reprisal', 'Dismantled'], 10);
  setPct(['守りのサンバ', 'トルバドゥール', 'タクティシャン', 'パッセージ・オブ・アームズ：効果', 'Shield Samba', 'Troubadour', 'Tactician', 'Passage of Arms'], 15);
  setPct(['マジックバリア', 'ダークミッショナリー', 'ハート・オブ・ライト', 'Magick Barrier', 'Dark Missionary', 'Heart of Light'], 0, 10);
  setPct(['フェイイルミネーション', 'セラフィックイルミネーション', 'Fey Illumination', 'Seraphic Illumination'], 0, 5);
  setPct(['牽制', 'Feint'], 10, 5); setPct(['アドル', 'Addle'], 5, 10);
  setPct(['ランパート', 'Rampart'], 20); setPct(['センチネル', 'ヴェンジェンス', 'シャドウウォール', 'ネビュラ', 'Sentinel', 'Vengeance', 'Shadow Wall', 'Nebula'], 30);
  setPct(['ガーディアン', 'ダムネーション', 'シャドウヴィジル', 'グレートネビュラ', 'Guardian', 'Damnation', 'Shadowed Vigil', 'Great Nebula'], 40);
  setPct(['ダークマインド', 'Dark Mind'], 10, 20);
  setPct(['オブレーション', 'カモフラージュ', 'インターベンション', '原初の血気', '原初の猛り', 'タウロコレ', 'Oblation', 'Camouflage', 'Intervention', 'Bloodwhetting', 'Nascent Flash', 'Taurochole'], 10);
  setPct(['ハート・オブ・ストーン', 'ハート・オブ・コランダム', 'ホーリーシェルトロン', 'ナイトの加護', 'アクアヴェール', 'Heart of Stone', 'Heart of Corundum', 'Holy Sheltron', "Knight's Resolve", 'Aquaveil'], 15);
  setPct(['インビンシブル', 'ホルムギャング', 'リビングデッド', 'ウォーキングデッド', 'ボーライド', 'Hallowed Ground', 'Holmgang', 'Living Dead', 'Walking Dead', 'Superbolide'], 100);
  setPct(['シールドウォール', 'Shield Wall'], 20); setPct(['エクストリームガード', 'Stronghold'], 40); setPct(['コラプシブル', 'Last Bastion', 'Land Waker', 'Dark Force', 'Gunmetal Soul'], 80);
  const mitPct = (name, dt) => { const v = MIT_PCT[name]; if (!v) return null; return dt === 1 ? v[0] : dt === 2 ? v[1] : Math.min(v[0], v[1]); };
  // HP left after the hit, as a share of max HP: below TIGHT = cut close; a mitigation is more than needed when
  // everyone would still have had SPARE left without it
  const TIGHT = 0.1, SPARE = 0.25;

  // opts.all: every enemy hit on the party, not only party-wide attacks and tankbusters — auto-attacks, hits on
  // one or two people (spreads, AoEs to dodge) and damage set off by a debuff, each as its own row
  function mitReport(pull, an, db, opts) {
    const o = opts || {};
    const shapes = (db && db.shapes) || {}, oopsy = (db && db.oopsy) || {};
    const party = new Set(pull.party);
    // enemy attacks that landed on the party: same name within 1 s counts as one (split stacks, 8 circles …)
    const events = [];
    for (const g of an.groups) {
      const aa = isAuto(g.name), avoid = !!(oopsy[g.id] && /Warn|Fail/.test(oopsy[g.id].cat));
      if (!o.all && (aa || avoid)) continue;
      const hits = g.hits.filter((h) => party.has(h.tgt) && h.dmg > 0 && h.mhp);
      if (!hits.length) continue;
      // copies of one mechanic going off together (or in a quick ripple) are one event
      const ev = events.find((e) => e.name === g.name && g.t >= e.t - 1000 && g.t - e.last <= 1500);
      if (ev) { ev.hits.push(...hits); ev.last = Math.max(ev.last, g.t); ev.t = Math.min(ev.t, g.t); ev.srcs.add(g.src); }
      else events.push({ t: g.t, last: g.t, id: g.id, name: g.name, hits: [...hits], aa, avoid, srcs: new Set([g.src]), boss: (pull.enemies[g.src] || {}).name || '' });
    }
    const out = [];
    for (const ev of events) {
      // one entry per person (the largest hit when several landed)
      const by = new Map();
      for (const h of ev.hits) if (!by.has(h.tgt) || by.get(h.tgt).dmg < h.dmg) by.set(h.tgt, h);
      const hs = [...by.values()];
      const tanks = hs.every((h) => ROLE[pull.jobs[h.tgt]] === 'tank');
      const big = hs.some((h) => h.dmg >= h.mhp * 0.1);
      // party-wide (3+ people), a tankbuster (only tanks, ≥ 35% of max HP), an auto-attack, or a hit on one or two
      const kind = ev.aa ? 'aa' : hs.length >= 3 && !ev.avoid ? 'raid' : tanks && hs.some((h) => h.dmg >= h.mhp * 0.35) && !ev.avoid ? 'tb' : 'hit';
      if (!o.all && (!big || (kind !== 'raid' && kind !== 'tb'))) continue;
      const dt = shapes[ev.id] && shapes[ev.id].dt || 0;
      const targets = hs.map((h) => {
        const smp = sampleAt(pull.pos[h.tgt], h.t - 1);
        const shield = smp && smp[6] ? Math.round(smp[6] / 100 * h.mhp) : 0;
        const m = mitsAt(pull, h.tgt, h.t);
        const mits = [...m.player.filter((x) => x.kind !== 'shield'), ...m.boss].map((x) => ({ name: x.name, kind: x.kind || 'self', p: mitPct(x.name, dt) }));
        const shields = m.player.filter((x) => x.kind === 'shield').map((x) => x.name);
        let keep = 1;
        for (const x of mits) if (x.p) keep *= 1 - x.p / 100;
        const hp = h.hp === null || h.hp === undefined ? h.mhp : h.hp;
        const died = an.deaths.some((d) => d.id === h.tgt && d.blow && Math.abs(d.blow.t - h.t) <= 300 && d.blow.id === h.id);
        // the logged damage includes what a barrier absorbed: HP lost = damage − barrier
        return { id: h.tgt, t: h.t, dmg: h.dmg, hp, mhp: h.mhp, shield, mits, shields, keep, after: hp - Math.max(0, h.dmg - shield), absorbed: h.dmg <= shield, died };
      });
      // an enrage or a wipe mechanic (far beyond max HP) is not a question of mitigation
      if (targets.every((x) => x.dmg >= x.mhp * 3)) continue;
      const minRate = Math.min(...targets.map((x) => x.after / x.mhp));
      const invuln = targets.some((x) => x.mits.some((m) => m.p >= 100));
      // set off by a debuff: a timed enemy debuff (≥ 5 s) on the person ran out right at the hit (時間圧縮 and the like);
      // vulnerability-up and the like that merely end at the same moment are not it
      const debuff = [...new Set(targets.flatMap((x) => pull.status.filter((st) => st.tgt === x.id && st.enemy && st.on && st.dur >= 5
        && Math.abs(st.t + st.dur * 1000 - x.t) <= 1500 && !/被.*ダメージ(増加|上昇)|Vulnerability|浮遊|拘束/.test(st.name)).map((st) => st.name)))];
      const dead = targets.filter((x) => x.died || x.after <= 0);
      // the same mitigation counted once, with how many of the targets it covered
      const mitMap = new Map();
      for (const x of targets) for (const m of x.mits) { const e = mitMap.get(m.name) || { name: m.name, kind: m.kind, p: m.p, n: 0 }; e.n++; mitMap.set(m.name, e); }
      const mits = [...mitMap.values()].sort((a, b) => b.n - a.n || (b.p || 0) - (a.p || 0));
      const shieldAvg = Math.round(targets.reduce((sm, x) => sm + x.shield / x.mhp, 0) / targets.length * 100);
      const mitAvg = Math.round((1 - targets.reduce((sm, x) => sm + x.keep, 0) / targets.length) * 100);
      let verdict = null, need = null;
      if (invuln) verdict = 'invuln';
      else if (dead.length) {
        verdict = 'short';
        // for the worst-off person who did not survive: extra mitigation (% of the damage) or barrier needed
        const w = dead.sort((a, b) => a.after / a.mhp - b.after / b.mhp)[0];
        need = { id: w.id, pct: Math.ceil((1 - (w.hp + w.shield) / w.dmg) * 1000) / 10, barrier: w.dmg - w.hp - w.shield + 1 };
      } else if (minRate < TIGHT) verdict = 'tight';
      out.push({ t: ev.t, id: ev.id, name: ev.name, boss: ev.boss, dt, n: targets.length, kind, tankbuster: kind === 'tb', avoid: ev.avoid, debuff, targets, mits, mitAvg, shieldAvg,
        minRate, dmgMin: Math.min(...targets.map((x) => x.dmg)), dmgMax: Math.max(...targets.map((x) => x.dmg)), verdict, need, spare: [] });
    }
    out.sort((a, b) => a.t - b.t);
    // attacks less than CHAIN apart are judged together: a mitigation taken away raises the damage of every hit
    // in the chain, and the extra HP lost carries over to the later hits
    // (only party-wide attacks and tankbusters chain; auto-attacks and small hits are judged one by one)
    const CHAIN = 4000, chains = [];
    let open = null;
    for (const e of out) {
      if (e.kind !== 'raid' && e.kind !== 'tb') { chains.push([e]); continue; }
      if (open && e.t - open[open.length - 1].t <= CHAIN) open.push(e); else { open = [e]; chains.push(open); }
    }
    for (const c of chains) {
      const settled = c.some((e) => e.verdict);
      const cands = new Map();
      for (const e of c) for (const m of e.mits) if (m.p && m.p < 100 && m.n >= Math.ceil(e.n / 2) && !cands.has(m.name)) cands.set(m.name, m.p);
      const spare = [];
      if (!settled) {
        // taken away from the strongest down, as long as everyone keeps SPARE of max HP after every hit
        const off = new Set();
        for (const [name] of [...cands.entries()].sort((a, b) => b[1] - a[1])) {
          off.add(name);
          const extra = {};
          let ok = true;
          for (const e of c) {
            for (const x of e.targets) {
              let mult = 1;
              for (const y of x.mits) if (off.has(y.name) && y.p) mult *= 1 - y.p / 100;
              const lostNow = Math.max(0, x.dmg / mult - x.shield), lostWas = Math.max(0, x.dmg - x.shield);
              const left = x.hp - (extra[x.id] || 0) - lostNow;
              if (left / x.mhp < SPARE) ok = false;
              extra[x.id] = (extra[x.id] || 0) + lostNow - lostWas;
            }
          }
          if (ok) spare.push(name); else off.delete(name);
        }
      }
      for (const e of c) {
        if (!e.verdict) { e.spare = spare.filter((name) => e.mits.some((m) => m.name === name)); e.verdict = e.spare.length ? 'over' : 'ok'; }
        if (c.length > 1) e.chain = { n: c.length, i: c.indexOf(e) + 1 };
      }
    }
    return out;
  }

  // ---- mitigation table (軽減表): the party's mitigation and heals along the fight's timeline ----
  // Rows are the attacks that land on the party (party-wide attacks and tankbusters, as in mitReport), with the
  // verdict; optionally the other cast mechanics as context rows. Each mitigation / heal goes to the attack it was
  // used for: mitigation (put up beforehand) to the next attack; a heal right after an attack, well before the
  // next one, to that attack (recovery). off = ms from the attack (minus = before it).
  // how long a mitigation / heal-over-time lasted (ms): a placed field's time on the ground, else the status of the
  // same name (or one that starts with it, 野戦治療の陣：効果) the user put up right then, else a known alias; 0 = instant
  // effects that leave no status of their own in the log (or one only when it triggers), in seconds
  const DUR_FIXED = { 'マクロコスモス': 15, 'ホロスコープ': 10, 'セラフィズム': 20, 'サモン・セラフィム': 20, '生命回生法': 10, '光の囁き': 21,
    'アルケインクレスト': 5, 'インプロビゼーション': 15, '秘策': 15, 'Macrocosmos': 15, 'Horoscope': 10, 'Seraphism': 20, 'Summon Seraph': 20,
    'Protraction': 10, 'Whispering Dawn': 21, 'Arcane Crest': 5, 'Improvisation': 15, 'Recitation': 15 };
  const DUR_ALIAS = { '意気軒昂の策': '鼓舞', '疾風怒濤の計': '怒濤の計', 'Adloquium': 'Galvanize', 'Deployment Tactics': 'Galvanize', 'Expedient': 'Desperate Measures' };
  function useDuration(pull, u) {
    const g = GROUND_FX[normHex(u.id)];
    if (g && g.dur) return g.dur;
    // (a pet's statuses carry the pet as their source: matched by name alone)
    const near = (pull.status || []).filter((x) => x.on && (x.src === u.src || (u.pet && !pull.party.includes(x.src) && !x.enemy)) && x.t >= u.t - 300 && x.t <= u.t + 1500 && x.dur > 0 && x.dur < 300);
    const pick = (f) => near.filter(f).reduce((m, x) => Math.max(m, x.dur), 0);
    const al = DUR_ALIAS[u.name];
    const d = pick((x) => x.name === u.name) || pick((x) => x.name.startsWith(u.name)) || (al ? pick((x) => x.name === al) : 0) || DUR_FIXED[u.name] || 0;
    // Macrocosmos ends when its user sets it off early (Microcosmos)
    if (u.name === 'マクロコスモス' || u.name === 'Macrocosmos') {
      const fin = (pull.pacts || []).find((a) => a.src === u.src && (a.name === 'ミクロコスモス' || a.name === 'Microcosmos') && a.t > u.t && a.t < u.t + d * 1000);
      if (fin) return fin.t - u.t;
    }
    return Math.round(d * 1000);
  }
  function mitTable(pull, an, db, opts) {
    const o = opts || {};
    const rows = mitReport(pull, an, db, { all: true }).map((e) => ({ t: e.t, id: e.id, name: e.name, boss: e.boss, kind: e.kind, dt: e.dt, n: e.n,
      // the hardest-hit person: damage before mitigation (logged ÷ what the mitigation let through), after it, the
      // mitigation % and the barrier they had
      rep: (() => { const x = e.targets.reduce((a, b) => (b.dmg / (b.keep || 1) > a.dmg / (a.keep || 1) ? b : a));
        return { raw: Math.round(x.dmg / (x.keep || 1)), dmg: x.dmg, mit: Math.round((1 - x.keep) * 100), shield: x.shield, after: Math.max(0, x.after), mhp: x.mhp }; })(),
      avoid: e.avoid, debuff: e.debuff, tg: e.targets.map((x) => x.id), verdict: e.verdict, minRate: e.minRate, dmgMax: e.dmgMax, cells: {},
      // damage each person took (logged amount, a barrier's share included) and the HP left after it
      dmg: Object.fromEntries(e.targets.map((x) => [x.id, { d: x.dmg, after: Math.max(0, x.after), mhp: x.mhp, shield: x.shield, died: x.died || x.after <= 0 }])) }));
    // mitigation is planned for the big attacks: party-wide attacks and tankbusters
    const hits = rows.filter((r) => r.kind === 'raid' || r.kind === 'tb');
    if (o.casts) {
      for (const c of pull.casts) {
        if (!c.dur || c.dur < 2 || isAuto(c.name)) continue;
        const end = c.t + c.dur * 1000;
        if (rows.some((r) => r.kind !== 'cast' && r.name === c.name && Math.abs(r.t - end) < 4000)) continue;   // the attack's own row stands for it
        const same = rows.find((r) => r.kind === 'cast' && r.name === c.name && Math.abs(r.t - end) <= 1500);
        if (same) { same.copies++; continue; }
        rows.push({ t: end, id: c.id, name: c.name, boss: c.srcName || '', kind: 'cast', tg: [], cells: {}, copies: 1 });
      }
      rows.sort((a, b) => a.t - b.t);
    }
    let unplaced = 0;
    const all = [];   // every use with its time and how long it lasted (the lanes draw these, placed or not)
    for (const u of supportUses(pull)) {
      // attacks that heal only their user (Soul Eater, Holy Spirit …) only when asked; ones that heal others
      // (Earthly Star, Pneuma …) are part of the healing plan
      // (an attack that is on the list for what it sets up, like Macrocosmos, heals nobody right away: it stays)
      if (u.atk && !o.attacks && u.h && u.h.length && u.h.every(([tg]) => tg === u.src)) continue;
      const dur = useDuration(pull, u);
      all.push({ id: u.src, name: u.name, kind: u.kind, t: u.t, dur, heal: u.heal || 0, pet: !!u.pet, n: u.n || 0 });
      const next = hits.find((r) => r.t >= u.t - 300);
      let prev = null;
      for (const r of hits) if (r.t < u.t - 300) prev = r; else break;
      let row = null;
      // a heal on one or two people right after they were hit (an auto-attack, a spread …) answers that hit
      const healed = (u.h || []).map(([tg]) => tg);
      const answer = u.kind === 'heal' && healed.length && healed.length <= 2
        ? [...rows].reverse().find((r) => r.kind !== 'cast' && r.t <= u.t + 300 && u.t - r.t <= 4000 && r.tg.some((id) => healed.includes(id))) : null;
      if (answer && answer.kind !== 'raid' && answer.kind !== 'tb') row = answer;
      else if (u.kind === 'heal' && prev && u.t - prev.t <= 6000 && (!next || next.t - u.t > 8000)) row = prev;
      else if (next && next.t - u.t <= 30000) row = next;
      else if (prev && u.t - prev.t <= 10000) row = prev;
      // far from any party-wide attack or tankbuster (long stretches of spreads and debuffs): the nearest attack row
      if (!row) {
        let best = null;
        for (const r of rows) if (r.kind !== 'cast' && (!best || Math.abs(r.t - u.t) < Math.abs(best.t - u.t))) best = r;
        if (best && Math.abs(best.t - u.t) <= 60000) row = best;
      }
      if (!row) { unplaced++; continue; }
      (row.cells[u.src] = row.cells[u.src] || []).push({ name: u.name, kind: u.kind, off: u.t - row.t, t: u.t, dur, heal: u.heal || 0, pet: !!u.pet, n: u.n || 0 });
    }
    return { rows, unplaced, all };
  }
  // ---- second by second (1秒ごと): what everyone pressed, what the enemies cast, what landed ----
  // One row per second of the pull. With the full action record (ACT host, FF Logs) every action is listed,
  // GCDs at the moment the cast began; with only the shared mitigation list (members of a share), that list.
  // kind: gcd / ogcd / mit / heal / boss (a debuff on the enemy). dmg = damage dealt, heal = HP restored.
  function secTable(pull, an, db, opts) {
    const o = opts || {}, table = o.table || null;
    const T = (id) => (table ? table[normHex(id)] : null);
    const inParty = (id) => pull.party.includes(id) || (pull.lb && id === pull.lb);
    const sup = supportUses(pull);
    const supAt = (src, name, t) => sup.find((u) => u.src === src && u.name === name && Math.abs(u.t - t) <= 150);
    const acts = [];
    const full = !!(pull.pacts && pull.pacts.length);
    if (full) {
      const byKey = new Map();
      for (const a of pull.pacts) {
        if (!inParty(a.src) || isAuto(a.name) || normHex(a.id) === '7') continue;
        const key = a.seq ? a.src + '#' + a.seq : a.src + '@' + a.t + '|' + a.id;
        let u = byKey.get(key);
        if (!u) { u = { t: a.t, src: a.src, id: a.id, name: /^item_/i.test(a.name) ? 'アイテム' : a.name, dmg: 0, heal: 0, pet: !!a.pet }; byKey.set(key, u); acts.push(u); }
        u.dmg += a.dmg || 0;
        for (const [, v] of a.heals || []) u.heal += v;
      }
      for (const u of acts) {
        const s = supAt(u.src, u.name, u.t), row = T(u.id);
        // gcd / ogcd from the game data; sup = what it does for the party (mit / heal / boss), when it is on that list
        u.kind = row && row[1] && !u.pet ? 'gcd' : 'ogcd';
        if (s) { u.sup = s.kind; if (s.atk && s.h && s.h.length && s.h.every(([tg]) => tg === u.src)) u.selfAtk = 1; }
        if (row && row[1] && !u.pet) {
          // a spell: listed at the second its cast began
          const c = (pull.pcasts || []).filter((x) => x.src === u.src && x.id === u.id && x.t <= u.t && x.t >= u.t - (x.dur || 0) * 1000 - 1500).pop();
          if (c && u.t - c.t >= 300) { u.cast = u.t - c.t; u.t = c.t; }
        }
      }
    } else for (const u of sup) acts.push({ t: u.t, src: u.src, id: u.id, name: u.name, kind: '', sup: u.kind, dmg: 0, heal: u.heal || 0, pet: !!u.pet });
    const hits = mitReport(pull, an, db, { all: true });
    const casts = (pull.casts || []).filter((c) => !isAuto(c.name) && c.dur > 0);
    const deaths = an.deaths || pull.deaths || [];
    const sec = (t) => Math.floor(t / 1000);
    const first = Math.min(0, ...acts.map((u) => sec(u.t)), ...casts.map((c) => sec(c.t)));
    const last = Math.max(sec(pull.end || 0), ...acts.map((u) => sec(u.t)));
    const rows = [];
    for (let s = first; s <= last; s++) rows.push({ s, t: s * 1000, enemy: [], cells: {}, taken: {}, died: [] });
    const at = (t) => rows[Math.min(rows.length - 1, Math.max(0, sec(t) - first))];
    // the same cast by several enemies in one second: one entry with how many
    for (const c of casts) {
      const r = at(c.t), same = r.enemy.find((e) => e.type === 'cast' && e.name === c.name);
      if (same) same.copies++; else r.enemy.push({ type: 'cast', name: c.name, dur: c.dur, copies: 1 });
    }
    for (const h of hits) {
      const r = at(h.t);
      r.enemy.push({ type: 'hit', name: h.name, kind: h.kind, n: h.n, dmgMax: h.dmgMax, verdict: h.verdict, debuff: h.debuff, dt: h.dt, avoid: h.avoid });
      for (const x of h.targets) (r.taken[x.id] = r.taken[x.id] || []).push({ name: h.name, kind: h.kind, d: x.dmg, after: Math.max(0, x.after), mhp: x.mhp, died: x.died || x.after <= 0 });
    }
    for (const u of acts.sort((a, b) => a.t - b.t)) {
      const r = at(u.t);
      (r.cells[u.src] = r.cells[u.src] || []).push({ name: u.name, kind: u.kind, sup: u.sup || '', selfAtk: !!u.selfAtk, dmg: u.dmg, heal: u.heal, pet: u.pet, cast: u.cast || 0, ms: u.t - r.t });
    }
    for (const d of deaths) if (pull.party.includes(d.id)) at(d.t).died.push(d.id);
    // debuffs the enemies put on the party (mechanic debuffs, not vulnerability-up and the like), and the moment a
    // timed one ran out on its own (where many mechanics go off)
    const NOISE = /被.*ダメージ(増加|上昇)|与ダメージ低下|Vulnerability|Damage Down|衰弱|Weakness|Brink of Death/;
    const st = (pull.status || []).filter((x) => x.enemy && pull.party.includes(x.tgt) && !NOISE.test(x.name));
    const addEv = (t, type, name, extra) => {
      const r = at(t), same = r.enemy.find((e) => e.type === type && e.name === name);
      if (same) same.n++; else r.enemy.push(Object.assign({ type, name, n: 1 }, extra));
    };
    for (const x of st) {
      if (!x.on || !(x.dur >= 3)) continue;
      addEv(x.t, 'debuff', x.name, { dur: x.dur >= 9000 ? 0 : x.dur });
      if (x.dur >= 9000) continue;
      const due = x.t + x.dur * 1000;
      const off = st.find((y) => !y.on && y.tgt === x.tgt && y.name === x.name && y.t >= x.t);
      if (off ? Math.abs(off.t - due) <= 1000 : due <= (pull.end || 0)) addEv(off ? off.t : due, 'expire', x.name, {});
    }
    return { rows, full };
  }

  // ---- mechanic knowledge (ギミック単位) ----
  // One record per resolution of a mechanic: zone, action, nth time it went off in the pull, the layout of enemy
  // AoEs / casts / adds around it, and for each position label (MT…D4) where that player stood, whether they
  // were fine, hit or killed by it, their head markers, and their path from 10 s before to 2 s after.
  // No names, character IDs or chat: records from many logs (and many parties) can be pooled safely.
  const KN_V = 1, TR_FROM = -10, TR_TO = 2;
  const r1 = (v) => Math.round(v * 10) / 10;
  const pullKey = (pull) => `${pull.zoneId || 0}@${String(pull.startLocal || '').replace(/\D/g, '') || Math.round(pull.t0 || 0)}`;
  const arenaCenter = (an) => (an && an.arena && an.arena.x !== undefined ? { x: an.arena.x, y: an.arena.y } : { x: 100, y: 100 });
  function nthTimes(an, id) {
    const ts = [];
    for (const g of an.groups) if (g.id === id && !ts.some((x) => Math.abs(x - g.t) < 1500)) ts.push(g.t);
    return ts.sort((x, y) => x - y);
  }
  const marksOf = (pull, id, t) => (pull.marks || []).filter((m) => m.tgt === id && m.t >= t - 15000 && m.t <= t + 1000).map((m) => m.id).sort().join(',');
  const packLayout = (items) => items.map((it) => [it.id, Math.round(it.rt / 100)].concat(...it.pts.map(([x, y]) => [r1(x), r1(y)])));
  const unpackLayout = (rows) => rows.map((r) => { const pts = []; for (let q = 2; q + 1 < r.length; q += 2) pts.push([r[q], r[q + 1]]); return { id: r[0], rt: r[1] * 100, pts }; });
  // MT/ST/T3, H1/H2/H3, D1–D4 from the log: MT = the tank the enemies' auto-attacks hit most; H1 = pure healers
  // first; D1・D2 melee, D3 physical ranged, D4 caster, the rest in the free D slots
  const MELEE_J = new Set(['MNK', 'DRG', 'NIN', 'SAM', 'RPR', 'VPR']), RANGED_J = new Set(['BRD', 'MCH', 'DNC']);
  function autoPositions(pull, an) {
    const out = {}, role = (j) => ROLE[j] || 'dps';
    const aa = {};
    for (const g of (an && an.groups) || []) if (isAuto(g.name)) for (const h of g.hits) aa[h.tgt] = (aa[h.tgt] || 0) + 1;
    pull.party.filter((id) => role(pull.jobs[id]) === 'tank').sort((x, y) => (aa[y] || 0) - (aa[x] || 0))
      .forEach((id, i) => { if (i < 3) out[id] = ['MT', 'ST', 'T3'][i]; });
    const hr = { WHM: 0, AST: 1, SCH: 2, SGE: 3 };
    pull.party.filter((id) => role(pull.jobs[id]) === 'healer').sort((x, y) => (hr[pull.jobs[x]] ?? 9) - (hr[pull.jobs[y]] ?? 9))
      .forEach((id, i) => { if (i < 3) out[id] = ['H1', 'H2', 'H3'][i]; });
    const free = new Set(['D1', 'D2', 'D3', 'D4']), left = [];
    for (const id of pull.party.filter((x) => role(pull.jobs[x]) === 'dps')) {
      const j = pull.jobs[id], want = MELEE_J.has(j) ? ['D1', 'D2'] : RANGED_J.has(j) ? ['D3'] : ['D4'];
      const sl = want.find((x) => free.has(x));
      if (sl) { out[id] = sl; free.delete(sl); } else left.push(id);
    }
    for (const id of left) { const sl = [...free][0]; if (sl) { out[id] = sl; free.delete(sl); } }
    return out;
  }
  // records for every mechanic resolution in a pull (enemy AoEs with a known shape; no auto-attacks or raidwides)
  function mechSamples(pull, an, labels, shapes) {
    const out = [], c = arenaCenter(an), src = pullKey(pull), day = String(pull.startLocal || '').slice(0, 10);
    const ids = new Set();
    for (const g of an.groups) {
      const sh = shapes && shapes[g.id];
      if (!sh || !sh.r || isAuto(g.name) || ((sh.ct === 2 || sh.ct === 5) && sh.r >= 30)) continue;
      ids.add(g.id);
    }
    const deadAt = (id, t) => an.deaths.some((d) => d.id === id && d.t < t - 1500 && (d.raisedAt === undefined || d.raisedAt === null || d.raisedAt > t));
    for (const id of ids) {
      nthTimes(an, id).forEach((T, n) => {
        const near = an.groups.filter((g) => g.id === id && Math.abs(g.t - T) <= 1500);
        const p = {};
        for (const [pid, lab] of Object.entries(labels)) {
          if (!pull.pos[pid] || deadAt(pid, T)) continue;
          const sm = sampleAt(pull.pos[pid], T);
          if (!sm || Math.abs(sm[0] - T) > 3000) continue;
          const died = an.deaths.some((d) => d.id === pid && Math.abs(d.t - T) <= 1500 && d.blow && d.blow.id === id);
          const hit = near.some((g) => g.hits.some((h) => h.tgt === pid && h.dmg > 0));
          const tr = [];
          for (let s2 = TR_FROM; s2 <= TR_TO; s2++) { const q = sampleAt(pull.pos[pid], T + s2 * 1000); tr.push(q ? r1(q[1]) : null, q ? r1(q[2]) : null); }
          p[lab] = [r1(sm[1]), r1(sm[2]), died ? 'd' : hit ? 'h' : 'ok', marksOf(pull, pid, T), tr];
        }
        if (Object.keys(p).length) out.push({ v: KN_V, z: pull.zoneId, id, n, src, day, c: [c.x, c.y], lay: packLayout(layoutAt(pull, an, T, shapes)), p });
      });
    }
    return out;
  }
  // a point of a record's path at offset ms from the mechanic (linear between the 1 s steps)
  function trackAt(tr, ms) {
    const f = Math.max(TR_FROM, Math.min(TR_TO, ms / 1000)) - TR_FROM, i = Math.floor(f), w = f - i;
    const at = (q) => (tr[q * 2] === null || tr[q * 2] === undefined ? null : [tr[q * 2], tr[q * 2 + 1]]);
    const a = at(i), b = at(Math.min(i + 1, (tr.length / 2) - 1));
    if (!a) return b; if (!b) return a;
    return [a[0] + (b[0] - a[0]) * w, a[1] + (b[1] - a[1]) * w];
  }

  // ---- draft: advice for one death (host only, 試作) ----
  // Party-wide mitigation each job brings: [name, kind, percent]. kind mit = damage taken −%, boss = on the enemy
  // (works only when that enemy is the attacker), barrier = barrier of % of max HP (0 = amount varies).
  // Percentages are rough guides; physical/magic differences are not considered.
  const PARTY_MIT = {
    PLD: [['ディヴァインヴェール', 'barrier', 10], ['パッセージ・オブ・アームズ', 'mit', 15], ['リプライザル', 'boss', 10]],
    WAR: [['シェイクオフ', 'barrier', 15], ['リプライザル', 'boss', 10]],
    DRK: [['ダークミッショナリー', 'mit', 10], ['リプライザル', 'boss', 10]],
    GNB: [['ハート・オブ・ライト', 'mit', 10], ['リプライザル', 'boss', 10]],
    WHM: [['テンパランス', 'mit', 10], ['リタージー・オブ・ベル', 'heal', 0], ['プレナリーインダルジェンス', 'heal', 0]],
    SCH: [['疾風怒濤の計', 'mit', 10], ['展開戦術', 'barrier', 0], ['フェイイルミネーション', 'mit', 5], ['サモン・セラフィム', 'barrier', 0], ['秘策', 'barrier', 0]],
    AST: [['運命の輪', 'mit', 10], ['ニュートラルセクト', 'barrier', 0], ['マクロコスモス', 'heal', 0], ['ホロスコープ', 'heal', 0]],
    SGE: [['ケーラコレ', 'mit', 10], ['ホーリズム', 'mit', 10], ['パンハイマ', 'barrier', 0], ['フィジスII', 'heal', 0]],
    MNK: [['牽制', 'boss', 10]], DRG: [['牽制', 'boss', 10]], NIN: [['牽制', 'boss', 10]], SAM: [['牽制', 'boss', 10]],
    RPR: [['牽制', 'boss', 10]], VPR: [['牽制', 'boss', 10]],
    BRD: [['トルバドゥール', 'mit', 15], ['地神のミンネ', 'heal', 0]], MCH: [['タクティシャン', 'mit', 15], ['ディスマントル', 'boss', 10]],
    DNC: [['守りのサンバ', 'mit', 15], ['癒しのワルツ', 'heal', 0]],
    BLM: [['アドル', 'boss', 10]], SMN: [['アドル', 'boss', 10]], RDM: [['アドル', 'boss', 10], ['マジックバリア', 'mit', 10]],
    PCT: [['アドル', 'boss', 10], ['テンペラグラッサ', 'barrier', 0]],
  };
  // recastOf(name) -> seconds (from the player action table), or 0 when unknown
  function advise(pull, an, death, opts) {
    const o = opts || {};
    const recastOf = o.recastOf || (() => 0);
    const T = death.blow ? death.blow.t : death.t;
    const dmg = death.blow ? death.blow.dmg : 0, hp = death.hpBefore, mhp = death.mhp;
    const res = { id: death.id, t: T, deathT: death.t, cls: death.cls, cause: death.cause, ability: death.ability, attacker: death.boss || '',
      dmg, hp, mhp, shortage: null, need: null, unused: [], flow: [], mech: null, position: null };
    // how much more it took to survive
    if (dmg && hp !== null && hp !== undefined && mhp) {
      res.shortage = dmg - hp;
      if (dmg >= mhp * 1.6) res.need = { tooBig: true };
      else if (res.shortage >= 0) {
        res.need = { mitPct: Math.max(1, Math.ceil((1 - hp / dmg) * 1000) / 10), barrier: res.shortage + 1, hpPct: Math.min(100, Math.ceil((dmg + 1) / mhp * 100)), fullHp: dmg < mhp };
      }
    }
    // party mitigation that was ready at that moment and not used
    const alive = (id) => !an.deaths.some((d) => d.id === id && d.t <= T && (d.raisedAt === undefined || d.raisedAt === null || d.raisedAt > T));
    const uses = supportUses(pull);
    const fromOtherEnemy = res.attacker && an.lastBoss && res.attacker !== an.lastBoss;
    // only when the death was a matter of numbers (not an instant kill, a wall or a hit far beyond max HP)
    const numeric = res.need && !res.need.tooBig;
    for (const id of numeric ? pull.party : []) {
      if (!alive(id)) continue;
      for (const [name, kind, pct] of PARTY_MIT[pull.jobs[id]] || []) {
        if (kind === 'heal' && !res.need.fullHp) continue;
        const rc = recastOf(name) * 1000;
        const last = uses.filter((u) => u.src === id && u.name === name && u.t <= T).pop();
        // effect still running from a recent use: it was used, not forgotten
        if (last && T - last.t < 15000) continue;
        const readyAt = last ? last.t + rc : 0;
        if (last && !rc) continue;
        if (readyAt > T) continue;
        const e = { src: id, name, kind, pct, readyFor: T - readyAt, everUsed: !!uses.find((u) => u.src === id && u.name === name) };
        if (res.need && !res.need.tooBig && res.shortage >= 0) {
          if (kind === 'mit' || kind === 'boss') e.enough = pct / 100 > 1 - hp / dmg;
          else if (kind === 'barrier' && pct) e.enough = mhp * pct / 100 > res.shortage;
        }
        if (kind === 'boss' && fromOtherEnemy) e.note = `攻撃した「${res.attacker}」にかけた場合のみ`;
        res.unused.push(e);
      }
    }
    const order = { true: 0, undefined: 1, false: 2 };
    res.unused.sort((x, y) => order[x.enough] - order[y.enough] || y.readyFor - x.readyFor);
    // the last seconds before the blow: damage the player took, party heals and mitigation used
    for (const r of death.recent || []) res.flow.push({ t: r.t, kind: 'hit', name: r.name, dmg: r.dmg, hp: r.hp, mhp: r.mhp });
    const from = (death.recent && death.recent.length ? death.recent[0].t : T - 10000) - 3000;
    for (const u of uses) {
      if (u.t < from || u.t > T) continue;
      const onVictim = (u.h || []).find((h) => h[0] === death.id);
      if (u.kind === 'heal' && !onVictim && u.n < 3) continue;
      if (u.atk && !onVictim) continue;
      res.flow.push({ t: u.t, kind: u.kind, name: u.name, src: u.src, heal: onVictim ? onVictim[1] : 0, n: u.n });
    }
    res.flow.sort((x, y) => x.t - y.t);
    // what kind of mechanic: resolutions of the same action at that moment
    if (death.blow && death.blow.id) {
      const gs = an.groups.filter((g) => g.id === death.blow.id && Math.abs(g.t - T) < 1200);
      const n = gs.map((g) => new Set(g.hits.map((h) => h.tgt)).size);
      const sh = o.shapes ? o.shapes[death.blow.id] : null;
      let kind = '';
      if (gs.length >= 2 && n.every((k) => k >= 2)) kind = `頭割り（${Math.round(n.reduce((s, k) => s + k, 0) / n.length)}人）×${gs.length}`;
      else if (gs.length >= 3 && n.every((k) => k === 1)) kind = `個人対象 ×${gs.length}（散開）`;
      else if (gs.length === 1 && n[0] >= 2 && sh && (sh.ct === 2 || sh.ct === 5)) kind = `頭割り（${n[0]}人）`;
      const shape = !sh ? '' : sh.ct === 3 || sh.ct === 13 ? `扇範囲 ${sh.r}m` : sh.ct === 4 || sh.ct === 12 || sh.ct === 8 ? `直線範囲 ${sh.r}m` : sh.ct === 10 ? `ドーナツ範囲 ${sh.r}m` : sh.ct === 11 ? `十字範囲 ${sh.r}m` : sh.r ? `円範囲 ${sh.r}m` : '';
      res.mech = { kind, shape, hits: n.reduce((s, k) => s + k, 0) };
    }
    // where the player usually stands for this mechanic. Compared per mechanic (ギミック単位): records of the same
    // resolution (zone, action, nth time it went off in the pull) from other pulls — the pulls loaded now, ones
    // kept in this browser and the shared knowledge — matched by position label (MT…D4), so records from other
    // parties count too. Random mechanics: only records whose layout of enemy AoEs, casts and adds matches
    // (turned by the arena's 45° rotations / mirror image), and where the player had the same head markers.
    // the same for one person (pid): where they usually stand at this mechanic, and the model record of their usual movement
    const usualFor = (pid) => {
      const lab = (o.labels || {})[pid];
      const k = nthTimes(an, death.blow.id).findIndex((x) => Math.abs(x - T) < 1500);
      const here = sampleAt(pull.pos[pid], T);
      const c = arenaCenter(an);
      const A = layoutAt(pull, an, T, o.shapes);
      const myMarks = marksOf(pull, pid, T);
      const mine = pullKey(pull);
      const pts = [];
      let skippedLayout = 0, skippedMarks = 0, informative = false;
      const seen = new Set();
      for (const smp of o.samples) {
        if (smp.z !== pull.zoneId || smp.id !== death.blow.id || smp.n !== k || smp.src === mine || seen.has(smp.src)) continue;
        const me = lab && smp.p[lab];
        // a good example: survived it; for an AoE to avoid, also not hit (stacks and the like are meant to be taken)
        if (!me || me[2] === 'd' || (me[2] === 'h' && o.avoidable && o.avoidable(death.blow.id))) continue;
        seen.add(smp.src);
        if ((me[3] || '') !== myMarks) { skippedMarks++; continue; }
        const m = bestXform(A, unpackLayout(smp.lay), c);
        if (m.spread >= 1) informative = true;
        if (m.cost > 3) { skippedLayout++; continue; }
        const [x, y] = xform(m.g, c, me[0], me[1]);
        pts.push({ x, y, src: smp.src, day: smp.day, t: T, g: m.g, cost: m.cost, tr: me[4] });
      }
      const layout = { skippedLayout, skippedMarks, informative, turned: pts.filter((q) => q.g.k || q.g.m).length, label: lab || null };
      if (!lab || !here || k < 0) return { status: 'nodata', n: 0, layout };
      else if (pts.length < 2) return { status: 'nodata', n: pts.length, cur: { x: here[1], y: here[2] }, layout };
      else {
        // group the usual spots (a mechanic can send the same player to one of a few places)
        const R = 5, cl = [];
        for (const q of pts) {
          const cc = cl.find((z) => Math.hypot(z.x - q.x, z.y - q.y) <= R);
          if (cc) { cc.pts.push(q); cc.x = cc.pts.reduce((sm, z) => sm + z.x, 0) / cc.pts.length; cc.y = cc.pts.reduce((sm, z) => sm + z.y, 0) / cc.pts.length; }
          else cl.push({ x: q.x, y: q.y, pts: [q] });
        }
        cl.sort((a, b) => b.pts.length - a.pts.length);
        const spots = cl.filter((z) => z.pts.length >= 2);
        const covered = spots.reduce((sm, z) => sm + z.pts.length, 0) / pts.length;
        const near = spots.map((z) => ({ c: z, d: Math.hypot(here[1] - z.x, here[2] - z.y) })).sort((a, b) => a.d - b.d)[0];
        const status = !spots.length || covered < 0.7 || spots.length > 3 ? 'varies' : near.d <= R ? 'same' : 'diff';
        // the model record for the ghost: closest to the spot's centre, and not standing in an AoE that went off
        // in this pull at that moment (a last guard against a wrong layout match)
        let model = null, unsafe = false;
        if (near && status !== 'varies') {
          const cand = near.c.pts.filter((q) => q.tr).sort((a, b) => Math.hypot(a.x - near.c.x, a.y - near.c.y) - Math.hypot(b.x - near.c.x, b.y - near.c.y));
          for (const q of cand) {
            if (o.avoidable && hitByAvoidable(an, T, q.x, q.y, o)) { unsafe = true; continue; }
            model = { src: q.src, day: q.day, g: q.g, tr: q.tr };
            break;
          }
        }
        return { status, n: pts.length, cur: { x: here[1], y: here[2] }, pts, model, center: c, layout, unsafe: unsafe && !model,
          spots: spots.map((z) => ({ x: z.x, y: z.y, n: z.pts.length })), dist: near ? near.d : null,
          usual: near ? { x: near.c.x, y: near.c.y } : null };
      }
    };
    if (death.blow && death.blow.id && o.samples) {
      res.position = usualFor(death.id);
      // everyone else at the same moment (the ghost for the whole party): only those with a model to replay
      if (o.party) res.party = pull.party.filter((id) => id !== death.id && pull.pos[id]).map((id) => ({ id, pos: usualFor(id) }))
        .filter((x) => x.pos && x.pos.model);
    }
    return res;
  }

  function rotation(pull, table) {
    if (pull._rot && pull._rot.table === table) return pull._rot;
    const acts = pull.pacts || [];
    const T = (id) => (table ? table[normHex(id)] : null);
    // downtime: stretches where nobody damaged an enemy (untargetable boss, transitions)
    const hitsT = acts.filter((a) => a.dmg > 0 && a.tgt && isNpcId(a.tgt)).map((a) => a.t).sort((x, y) => x - y);
    const down = [];
    for (let i = 1; i < hitsT.length; i++) if (hitsT[i] - hitsT[i - 1] > 6000) down.push([hitsT[i - 1] + 2500, hitsT[i] - 2500]);
    const start = hitsT.length ? Math.max(0, hitsT[0] - 2500) : 0, end = pull.end;
    const players = {};
    for (const id of pull.party) {
      const mine = acts.filter((a) => a.src === id);
      // one entry per use (an AoE writes one line per target)
      const uses = [];
      const seen = new Set();
      for (const a of mine) {
        const key = a.seq ? a.seq : a.id + '@' + a.t;
        if (seen.has(key)) { const u = uses[uses.length - 1]; if (u && u.key === key) { u.dmg += a.dmg; } continue; }
        seen.add(key);
        uses.push({ key, t: a.t, id: a.id, name: a.name, pet: !!a.pet, dmg: a.dmg });
      }
      const gcds = [], ogcds = [];
      for (const u of uses) {
        if (isAuto(u.name) || normHex(u.id) === '7') continue;
        const row = T(u.id);
        const item = /^item_/i.test(u.name);
        const name = item ? 'アイテム' : row ? row[0] : u.name;
        if (row && row[1] && !u.pet) {
          const c = (pull.pcasts || []).filter((x) => x.src === id && x.id === u.id && x.t <= u.t && x.t >= u.t - (x.dur || 0) * 1000 - 1500).pop();
          gcds.push({ t: c ? c.t : u.t, done: u.t, cast: c ? u.t - c.t : 0, id: u.id, name, recast: row[3] });
        } else ogcds.push({ t: u.t, id: u.id, name, pet: u.pet, item });
      }
      gcds.sort((x, y) => x.t - y.t);
      // the player's GCD from the spacing of back-to-back GCDs (2.5 s scaled by skill/spell speed)
      const iv = [];
      for (let i = 1; i < gcds.length; i++) { const d = gcds[i].t - gcds[i - 1].t; if (d >= 1400 && d <= 3600) iv.push(d); }
      iv.sort((x, y) => x - y);
      const gcd = iv.length >= 5 ? iv[Math.floor(iv.length * 0.4)] : 2500;
      for (let i = 0; i < gcds.length; i++) {
        const g = gcds[i];
        const base = g.recast && g.recast !== 25 ? g.recast * 100 * gcd / 2500 : gcd;
        g.end = g.t + Math.max(base, g.cast + 100);
        if (gcds[i + 1]) g.end = Math.min(g.end, gcds[i + 1].t);
      }
      // time the player could have been pressing buttons: alive, boss targetable
      const deadIv = [];
      for (const d of pull.deaths.filter((x) => x.id === id)) {
        const back = (pull.pos[id] || []).find((x) => x[0] > d.t + 2000 && x[4] > 0);
        deadIv.push([d.t, back ? back[0] : end]);
      }
      players[id] = { gcds, ogcds, gcd, dead: deadIv,
        dmg: mine.reduce((n, a) => n + a.dmg, 0),
        heal: mine.reduce((n, a) => n + (a.heals || []).reduce((m, h) => m + h[1], 0), 0) };
    }
    const r = { table, start, end, down, players };
    Object.defineProperty(pull, '_rot', { value: r, enumerable: false, configurable: true, writable: true });
    return r;
  }
  // GCD uptime of one player between from and to (ms): share of usable time covered by GCDs
  function gcdUptime(rot, id, from, to) {
    const P = rot.players[id];
    if (!P) return null;
    const a = Math.max(from, rot.start), b = Math.min(to, rot.end);
    if (b <= a) return null;
    // usable windows = [a,b] minus downtime minus dead time
    let win = [[a, b]];
    const cut = (iv) => {
      const out = [];
      for (const [x, y] of win) {
        if (iv[1] <= x || iv[0] >= y) { out.push([x, y]); continue; }
        if (iv[0] > x) out.push([x, iv[0]]);
        if (iv[1] < y) out.push([iv[1], y]);
      }
      win = out;
    };
    for (const iv of rot.down) cut(iv);
    for (const iv of P.dead) cut(iv);
    const usable = win.reduce((n, [x, y]) => n + (y - x), 0);
    if (usable < 1000) return null;
    let covered = 0;
    for (const g of P.gcds) for (const [x, y] of win) covered += Math.max(0, Math.min(g.end, y) - Math.max(g.t, x));
    return { pct: Math.min(1, covered / usable), usable, covered, n: P.gcds.filter((g) => g.t >= a && g.t < b).length };
  }

  const api = { CHANNEL_FX, supportUses, advise, mitReport, mitTable, secTable, MIT_PCT, PARTY_MIT, xform, mechSamples, autoPositions, pullKey, trackAt, KN_V, backfill, GROUND_FX, GROUND_END, rotation, gcdUptime, isAuto, configure, localize, needsNames, detectArena, edgeGap, fromFFLogs, FFL_JOB, Parser, analyze, buildStats, phaseStarts, bossAt, mitsAt, mitIndex, MIT_INFO, groupHits, sampleAt, statusAt, fmt, JOBS, ROLE, MITIGATION, decodeDamage };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.WipeScope = api;
})(typeof window !== 'undefined' ? window : globalThis);
