/* GitHub Pages 판: 서버가 없으므로 app.js 의 /api/* 요청을 브라우저에서 처리한다. */
(function () {
  'use strict';
  const realFetch = window.fetch.bind(window);
  const cache = {};
  const load = (path) => cache[path] || (cache[path] = realFetch('/data/' + path).then((r) => {
    if (!r.ok) { delete cache[path]; throw new Error('데이터를 불러오지 못했습니다.'); }
    return r.json();
  }));
  const MINE = 'xi_my_lineups';
  const mine = () => { try { return JSON.parse(localStorage.getItem(MINE)) || []; } catch (e) { return []; } };
  const reply = (body, status) => new Response(JSON.stringify(body), { status: status || 200, headers: { 'Content-Type': 'application/json' } });
  const fail = (detail, status) => reply({ detail }, status || 400);

  async function playersOf(code) {
    if (code) return load('players/' + code + '.json').catch(() => []);
    const list = (await load('countries.json')).countries;
    return (await Promise.all(list.map((c) => playersOf(c.fifa_code)))).flat();
  }

  const n = (v) => v || 0;
  const name = (a, b) => (a.name_ko < b.name_ko ? -1 : a.name_ko > b.name_ko ? 1 : 0);
  const SORT = {
    caps_desc: (a, b) => n(b.official_caps) - n(a.official_caps) || n(b.official_goals) - n(a.official_goals) || name(a, b),
    goals_desc: (a, b) => n(b.official_goals) - n(a.official_goals) || n(b.official_caps) - n(a.official_caps) || name(a, b),
    name_asc: (a, b) => name(a, b) || n(b.official_caps) - n(a.official_caps),
    debut_asc: (a, b) => (a.career_start_year ?? 9999) - (b.career_start_year ?? 9999) || n(b.official_caps) - n(a.official_caps),
    debut_desc: (a, b) => n(b.career_start_year) - n(a.career_start_year) || n(b.official_caps) - n(a.official_caps),
  };

  async function search(q) {
    const code = (q.get('country_code') || q.get('country') || '').toUpperCase().trim();
    let rows = await playersOf(code);
    const text = (q.get('search') || q.get('q') || '').trim().toLowerCase();
    if (text) rows = rows.filter((p) => [p.name_ko, p.name_en, p.aliases_search, p.name_native, p.major_clubs_ko].some((v) => (v || '').toLowerCase().includes(text)));
    const decade = q.get('decade');
    if (decade && decade !== 'all') rows = rows.filter((p) => String(p.decade_tags || '').includes(decade) || p.primary_decade === decade);
    const pos = (q.get('position') || '').toUpperCase();
    if (pos && pos !== 'ALL') {
      rows = rows.filter((p) => (['GK', 'DF', 'MF', 'FW'].includes(pos) ? p.position_group === pos
        : p.primary_position === pos || String(p.secondary_positions || '').includes(pos)));
    }
    const active = q.get('active_status');
    if (active === 'active') rows = rows.filter((p) => p.is_active_player === 1);
    if (active === 'retired') rows = rows.filter((p) => p.is_active_player === 0);
    rows = rows.slice().sort(SORT[q.get('sort_by')] || SORT.caps_desc).slice(0, Number(q.get('limit')) || 500);
    return { count: rows.length, total_eligible: rows.length, players: rows };
  }

  // 공유 주소에 선발 11명을 그대로 담는다.
  const pack = (req) => 's.' + btoa(String.fromCharCode(...new TextEncoder().encode(JSON.stringify([
    req.country_fifa_code, req.formation_code, req.team_name, req.tactical_style, req.board_color_theme, req.team_description || '', req.captain_player_id || 0,
    req.players.map((p) => [p.slot_index, p.slot_code, p.slot_label_ko || '', p.player_id, p.x, p.y, p.jersey_number || 0, p.is_captain ? 1 : 0]),
  ])))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const unpack = (slug) => {
    const raw = atob(slug.slice(2).replace(/-/g, '+').replace(/_/g, '/'));
    const a = JSON.parse(new TextDecoder().decode(Uint8Array.from(raw, (c) => c.charCodeAt(0))));
    return { country_fifa_code: a[0], formation_code: a[1], team_name: String(a[2]).slice(0, 80), tactical_style: a[3], board_color_theme: a[4], team_description: a[5], captain_player_id: a[6] || null,
      players: a[7].slice(0, 11).map((p) => ({ slot_index: p[0], slot_code: p[1], slot_label_ko: p[2], player_id: p[3], x: p[4], y: p[5], jersey_number: p[6] || null, is_captain: !!p[7] })) };
  };

  async function snapshot(req, slug) {
    if (!Array.isArray(req.players) || req.players.length !== 11) throw new Error('베스트11은 정확히 11명의 선수를 배치해야 합니다.');
    if (new Set(req.players.map((p) => p.player_id)).size !== 11) throw new Error('동일한 선수를 두 번 배치할 수 없습니다.');
    if (!String(req.team_name || '').trim()) throw new Error('팀 이름을 입력해주세요.');
    const code = String(req.country_fifa_code || '').toUpperCase();
    const country = (await load('countries.json')).countries.find((c) => c.fifa_code === code);
    if (!country) throw new Error('선택한 국가를 찾을 수 없습니다.');
    const pool = await playersOf(code);
    const players = req.players.slice().sort((a, b) => a.slot_index - b.slot_index).map((s) => {
      const p = pool.find((x) => x.id === s.player_id);
      if (!p) throw new Error('이 대표팀에서 A매치 30경기 이상이 확인되지 않는 선수가 있습니다.');
      return { slot_index: s.slot_index, slot_code: s.slot_code, slot_label_ko: s.slot_label_ko || s.slot_code, x: s.x, y: s.y, player_id: p.id,
        name_ko: p.name_ko, name_en: p.name_en, primary_position: p.primary_position, official_caps: p.official_caps, official_goals: p.official_goals,
        active_period_label: p.active_period_label, primary_decade: p.primary_decade, image_url: p.image_url,
        jersey_number: s.jersey_number || p.fallback_number || s.slot_index + 1,
        is_captain: !!(s.is_captain || req.captain_player_id === p.id), play_style_ko: p.play_style_ko, major_honors_ko: p.major_honors_ko, fact_bio_ko: p.fact_bio_ko };
    });
    return { share_slug: slug, country_id: country.id, country_fifa_code: code, country_name_ko: country.name_ko, country_name_en: country.name_en,
      flag_emoji: country.flag_emoji, flag_svg_url: country.flag_svg_url, kit_primary_color: country.kit_primary_color, kit_secondary_color: country.kit_secondary_color,
      kit_text_color: country.kit_text_color, team_name: String(req.team_name).trim(), formation_code: req.formation_code, tactical_style: req.tactical_style,
      board_color_theme: req.board_color_theme, team_description: req.team_description, captain_player_id: req.captain_player_id,
      created_at: new Date().toLocaleString('sv-SE').slice(0, 16), players };
  }

  const allLineups = async () => mine().concat((await load('lineups.json')).lineups);

  async function visits(add) {
    const API = 'https://countapi.mileshilliard.com/api/v1/';
    const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Seoul' }).format(new Date());
    const one = async (key) => {
      let r = await realFetch(API + (add ? 'hit/' : 'get/') + key);
      if (!r.ok && !add) r = await realFetch(API + 'hit/' + key);
      return Number((await r.json()).value);
    };
    const [total, today] = await Promise.all([one('raspos_all_time_xi_total'), one('raspos_all_time_xi_' + day)]);
    // 109 = 이전 서버에서 2026-12-03 까지 센 누적 방문
    return { total_visitors: total + 109, today_visitors: today, date: day };
  }

  async function handle(url, init) {
    const path = url.pathname;
    const method = (init.method || 'GET').toUpperCase();
    if (path === '/api/bootstrap') {
      const boot = Object.assign({}, await load('bootstrap.json'));
      boot.lineups = (await allLineups()).slice(0, 15);
      delete boot.visitor_stats;
      return reply(boot);
    }
    if (path === '/api/countries') return reply(await load('countries.json'));
    if (path === '/api/formations') return reply(await load('formations.json'));
    if (path === '/api/data-quality') return reply(await load('quality.json'));
    if (path === '/api/players') return reply(await search(url.searchParams));
    let m = path.match(/^\/api\/players\/(\d+)$/);
    if (m) return reply(await load('player/' + m[1] + '.json'));
    if (path === '/api/stats/visit') return reply(await visits(url.searchParams.get('increment') === '1'));
    if (path === '/api/lineups' && method === 'GET') return reply({ lineups: await allLineups() });
    if (path === '/api/lineups' && method === 'POST') {
      const req = JSON.parse(init.body);
      const slug = pack(req);
      const snap = await snapshot(req, slug);
      const row = { id: Date.now(), share_slug: slug, country_fifa_code: snap.country_fifa_code, country_name_ko: snap.country_name_ko, team_name: snap.team_name,
        formation_code: snap.formation_code, tactical_style: snap.tactical_style, board_color_theme: snap.board_color_theme, team_description: snap.team_description,
        view_count: 0, created_at: snap.created_at, snapshot: snap };
      try { localStorage.setItem(MINE, JSON.stringify([row].concat(mine().filter((l) => l.share_slug !== slug)).slice(0, 30))); } catch (e) { /* 저장 못 해도 공유 주소는 동작 */ }
      return reply({ id: row.id, share_slug: slug, share_url: '/?team=' + slug, lineup: snap });
    }
    m = path.match(/^\/api\/lineups\/([^/]+)$/);
    if (m) {
      const slug = decodeURIComponent(m[1]);
      if (slug.startsWith('s.')) return reply(await snapshot(unpack(slug), slug));
      const row = (await allLineups()).find((l) => l.share_slug === slug);
      return row ? reply(Object.assign({}, row.snapshot, { id: row.id, view_count: row.view_count })) : fail('저장된 베스트11을 찾을 수 없습니다.', 404);
    }
    return fail('이 기능은 제공하지 않습니다.', 404);
  }

  window.fetch = (input, init) => {
    const url = new URL(typeof input === 'string' ? input : input.url, location.href);
    if (url.origin !== location.origin || !url.pathname.startsWith('/api/')) return realFetch(input, init);
    return handle(url, init || {}).catch((e) => fail(e.message));
  };

  const team = new URLSearchParams(location.search).get('team');
  if (team) window.__INITIAL_SHARE_CONTEXT__ = { type: 'team', slug: team };
})();
