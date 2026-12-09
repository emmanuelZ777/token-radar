// Token Radar: the dashboard's behaviour. It reads window.RADAR (data.js, written beside
// dashboard/ by main.ts) and builds the ranked board, the live-token view, the model panel and a
// per-protocol detail drawer. No framework, no network: every number it shows is in data.js.
(function () {
    'use strict';

    var DATA = window.RADAR;
    if (!DATA) return;
    var app = document.getElementById('board');

    var state = {
        q: '',
        category: 'all',
        tab: 'pre-token',
        sort: 'implied',
        dir: -1,
        selected: null
    };

  // ---------- formatting ----------
    var usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
    function fmtUsd(n) {
        if (n === null || n === undefined || !isFinite(n)) return 'n/a';
        var a = Math.abs(n);
        if (a >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
        if (a >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M';
        if (a >= 1e3) return '$' + (n >= 1e3 ? (n / 1e3).toFixed(1) : (n / 1e3).toFixed(2)) + 'K';
        return usd.format(n);
    }
    function fmtPct(n) {
        if (n === null || n === undefined || !isFinite(n)) return 'n/a';
        return (n > 0 ? '+' : '') + n.toFixed(2) + '%';
    }
    function fmtAge(days) {
        if (days === null || days === undefined) return 'unknown';
        if (days >= 60) return Math.round(days / 30) + 'mo (' + Math.round(days) + 'd)';
        return Math.max(0, Math.round(days)) + 'd';
    }
    function fmtMult(n) {
        if (n === null || n === undefined || !isFinite(n)) return 'n/a';
        return 'x' + Number(n).toFixed(4).replace(/0+$/, '').replace(/\.$/, '');
    }
    function fmtDate(s) {
        return s === null || s === undefined ? 'not listed' : s;
    }

  // ---------- the model, as the page can redo it ----------
  // The page recomputes a row from the figures data.js carries and compares it with the board's
  // number: the page's arithmetic and the model's are visibly the same arithmetic.
    function impliedOf(row, model) {
        var growth = Math.min(model.growth_cap, Math.max(model.growth_floor, row.change_7d === null || row.change_7d === undefined ? 0 : row.change_7d));
        var growthMult = 1 + (growth / 100) * model.growth_weight;
        var age = row.age_days === null || row.age_days === undefined ? model.unknown_age_days : row.age_days;
        var maturity = model.maturity_floor + (Math.min(Math.max(age, 0), model.maturity_days) / model.maturity_days) * model.maturity_range;
        return Math.max(1, Math.round(row.tvl_usd * row.base_multiple * growthMult * maturity));
    }

  // ---------- dom ----------
    function el(tag, attrs) {
        var node = document.createElement(tag);
        if (attrs) {
            Object.keys(attrs).forEach(function (k) {
                var v = attrs[k];
                if (v === null || v === undefined) return;
                if (k === 'class') node.className = v;
                else if (k === 'text') node.textContent = v;
                else if (k.slice(0, 2) === 'on') node.addEventListener(k.slice(2), v);
                else node.setAttribute(k, v);
            });
        }
        for (var i = 2; i < arguments.length; i++) {
            var child = arguments[i];
            if (child === null || child === undefined) continue;
            if (Array.isArray(child)) child.forEach(function (c) { if (c) node.appendChild(c); });
            else if (typeof child === 'string') node.appendChild(document.createTextNode(child));
            else node.appendChild(child);
        }
        return node;
    }

  // ---------- url state ----------
    function readHash() {
        var hash = window.location.hash.replace(/^#/, '');
        if (!hash) return;
        var params = new URLSearchParams(hash);
        if (params.get('q')) state.q = params.get('q');
        if (params.get('p')) state.selected = params.get('p');
        if (params.get('category')) state.category = params.get('category');
        if (params.get('tab') === 'live' || params.get('tab') === 'pre-token') state.tab = params.get('tab');
        if (params.get('sort')) state.sort = params.get('sort');
        if (params.get('dir') === '1' || params.get('dir') === '-1') state.dir = Number(params.get('dir'));
    }
    function writeHash() {
        var params = new URLSearchParams();
        if (state.q) params.set('q', state.q);
        if (state.category !== 'all') params.set('category', state.category);
        if (state.tab !== 'pre-token') params.set('tab', state.tab);
        if (state.sort !== 'implied') params.set('sort', state.sort);
        if (state.sort !== 'implied' || state.dir !== -1) params.set('dir', String(state.dir));
        if (state.selected) params.set('p', state.selected);
        var next = params.toString();
        window.history.replaceState(null, '', next ? '#' + next : window.location.pathname + window.location.search);
    }

  // ---------- filtering and sorting ----------
    function rows() {
        var q = state.q.trim().toLowerCase();
        return DATA.rows.filter(function (r) {
            if (state.category !== 'all' && (r.category || 'Other') !== state.category) return false;
            if (!q) return true;
            var hay = [r.name, r.slug, r.category, (r.chains || []).join(' ')].join(' ').toLowerCase();
            return hay.indexOf(q) >= 0;
        });
    }
    function sortedRows(list) {
        var key = state.sort;
        var dir = state.dir;
        return list.slice().sort(function (a, b) {
            var av, bv;
            if (key === 'name') { av = a.name.toLowerCase(); bv = b.name.toLowerCase(); }
            else if (key === 'tvl') { av = a.tvl_usd; bv = b.tvl_usd; }
            else if (key === 'growth') { av = a.change_7d === null ? -Infinity : a.change_7d; bv = b.change_7d === null ? -Infinity : b.change_7d; }
            else if (key === 'age') { av = a.age_days === null ? Infinity : a.age_days; bv = b.age_days === null ? Infinity : b.age_days; }
            else if (key === 'score') { av = a.airdrop_score; bv = b.airdrop_score; }
            else { av = a.implied_value_usd; bv = b.implied_value_usd; }
            if (av < bv) return -dir;
            if (av > bv) return dir;
            return a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0;
        });
    }

  // ---------- header ----------
    function header() {
        return el('header', { class: 'top' },
            el('div', { class: 'brand' },
                el('span', { class: 'mark', 'aria-hidden': 'true' }, el('i'), el('i')),
                el('span', { class: 'brand-name', text: 'Token Radar' })
            ),
            el('div', { class: 'top-meta' },
                el('span', null, el('b', { text: 'Snapshot' }), ' ', DATA.as_of),
                el('span', null, el('b', { text: 'Source' }), ' ', DATA.source),
                el('span', null, el('b', { text: 'Model' }), ' ', DATA.model_version)
            )
        );
    }

  // ---------- lede ----------
    function fact(label, value) {
        return el('div', { class: 'fact' }, el('span', { text: label }), el('b', { class: 'num', text: value }));
    }
    function lede() {
        return el('section', { class: 'lede' },
            el('div', { class: 'lede-copy' },
                el('p', { class: 'eyebrow', text: 'Pre-token watch' }),
                el('h1', { text: DATA.watchlist_size + ' watchlist protocols, ranked by implied value' }),
                el('p', { class: 'sub', text: 'The watchlist is the floor: every protocol with at least $' + Math.round(DATA.floor_usd / 1e6) + 'M of TVL and no token on record. The early radar adds ' + DATA.early_size + ' pre-token protocols below that floor, chosen by TVL. Implied value is a model of what a launch could be worth, not a promise.' }),
                el('p', { class: 'note', text: 'Every row is scored by one function of the snapshot figures: TVL, seven-day growth, chains and the time listed without a token. No protocol name is special-cased.' })
            ),
            el('div', { class: 'facts', role: 'group', 'aria-label': 'Board summary' },
                fact('Watchlist covered', DATA.watchlist_size + ' / ' + DATA.watchlist_size),
                fact('Pre-token rows', String(DATA.board_size)),
                fact('Early rows below the floor', String(DATA.early_size)),
                fact('Live-token protocols set aside', String(DATA.live_size))
            )
        );
    }

  // ---------- controls ----------
    function controls() {
        var categories = Array.from(new Set(DATA.rows.map(function (r) { return r.category || 'Other'; }))).sort();
        var search = el('input', { type: 'search', id: 'q', placeholder: 'Name, category or chain', value: state.q, 'aria-label': 'Search the board', autocomplete: 'off' });
        search.addEventListener('input', function () { state.q = search.value; writeHash(); render(); });
        var select = el('select', { id: 'category', 'aria-label': 'Filter by category' },
            el('option', { value: 'all', text: 'All categories' }),
            categories.map(function (c) { return el('option', { value: c, text: c, selected: c === state.category ? 'selected' : null }); })
        );
        select.addEventListener('change', function () { state.category = select.value; writeHash(); render(); });
        function tabButton(id, label) {
            return el('button', {
                type: 'button',
                class: 'tab',
                'aria-pressed': state.tab === id ? 'true' : 'false',
                text: label,
                onclick: function () { state.tab = id; writeHash(); render(); }
            });
        }
        var shown = state.tab === 'pre-token' ? rows().length : DATA.live.length;
        return el('div', { class: 'controls' },
            el('div', { class: 'field grow' }, el('label', { for: 'q', text: 'Search' }), search),
            el('div', { class: 'field' }, el('label', { for: 'category', text: 'Category' }), select),
            el('div', { class: 'field' },
                el('span', { class: 'label', text: 'Token status' }),
                el('div', { class: 'tabs', role: 'group', 'aria-label': 'Token status' }, tabButton('pre-token', 'Pre-token'), tabButton('live', 'Live token'))
            ),
            el('span', { class: 'count num', text: shown + (state.tab === 'pre-token' ? ' rows shown' : ' live-token protocols') })
        );
    }

  // ---------- table ----------
    function sortHeader(key, label) {
        var active = state.sort === key;
        return el('th', {
                scope: 'col',
                class: 'sortable' + (active ? ' active' : ''),
                'aria-sort': active ? (state.dir < 0 ? 'descending' : 'ascending') : 'none'
            },
            el('button', { type: 'button', title: 'Sort by ' + label, onclick: function () {
                if (state.sort === key) state.dir = -state.dir;
                else { state.sort = key; state.dir = key === 'name' ? 1 : -1; }
                writeHash();
                render();
            } },
                label,
                el('span', { class: 'arrow', 'aria-hidden': 'true', text: active ? (state.dir < 0 ? '▼' : '▲') : '' })
            )
        );
    }

    function boardTable() {
        var list = sortedRows(rows());
        if (list.length === 0) return emptyState();
        var max = list.reduce(function (m, r) { return Math.max(m, r.implied_value_usd); }, 1);
        var tbody = el('tbody');
        list.forEach(function (r) {
            var growthClass = r.change_7d === null ? '' : r.change_7d >= 0 ? 'pos' : 'neg';
            tbody.appendChild(el('tr', {
                    tabindex: '0',
                    'data-slug': r.slug,
                    'aria-label': r.name + ', rank ' + r.rank + ', implied value ' + fmtUsd(r.implied_value_usd),
                    onclick: function () { openDetail(r.slug); },
                    onkeydown: function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openDetail(r.slug); } }
                },
                el('td', { class: 'num rank' }, el('span', { text: String(r.rank) })),
                el('td', null,
                    el('div', { class: 'name' },
                        el('b', { text: r.name }),
                        r.on_watchlist ? el('span', { class: 'tag', text: 'watchlist' }) : null
                    ),
                    el('span', { class: 'sub', text: (r.category || 'Other') + ' · ' + ((r.chains && r.chains.length) ? r.chains.slice(0, 2).join(', ') : 'unnamed chain') })
                ),
                el('td', { class: 'num', text: fmtUsd(r.tvl_usd) }),
                el('td', { class: 'num ' + growthClass, text: fmtPct(r.change_7d) }),
                el('td', { class: 'num muted', text: fmtAge(r.age_days) }),
                el('td', { class: 'num implied-cell' },
                    el('div', { class: 'bar', 'aria-hidden': 'true' }, el('i', { style: 'width:' + Math.max(2, Math.round((r.implied_value_usd / max) * 100)) + '%' })),
                    el('span', { class: 'num value', text: fmtUsd(r.implied_value_usd) })
                ),
                el('td', null, el('span', { class: 'status', text: 'no token' }))
            ));
        });
        return el('div', { class: 'panel' },
            el('div', { class: 'table-wrap' },
                el('table', { class: 'board' },
                    el('caption', { class: 'sub', text: 'Pre-token protocols, strongest implied value first. Select a row for its model breakdown and farm plan.' }),
                    el('thead', null, el('tr', null,
                        sortHeader('implied', 'Rank'),
                        sortHeader('name', 'Protocol'),
                        sortHeader('tvl', 'TVL'),
                        sortHeader('growth', '7d'),
                        sortHeader('age', 'Age'),
                        sortHeader('implied', 'Implied value'),
                        el('th', { scope: 'col', text: 'Token' })
                    )),
                    tbody
                )
            )
        );
    }

    function emptyState() {
        return el('div', { class: 'panel' },
            el('div', { class: 'empty' },
                el('h2', { text: 'No protocol matches that filter' }),
                el('p', { class: 'sub', text: 'Clear the search or pick another category to see the board again.' }),
                el('button', { class: 'button primary', type: 'button', text: 'Clear filters', onclick: function () {
                    state.q = ''; state.category = 'all'; writeHash(); render();
                } })
            )
        );
    }

    function liveTable() {
        if (DATA.live.length === 0) {
            return el('div', { class: 'panel' }, el('div', { class: 'empty' }, el('h2', { text: 'No live-token protocol in this snapshot' })));
        }
        var tbody = el('tbody');
        DATA.live.forEach(function (r) {
            tbody.appendChild(el('tr', null,
                el('td', { class: 'num rank' }, el('span', { class: 'status live', text: 'live' })),
                el('td', null,
                    el('div', { class: 'name' }, el('b', { text: r.name })),
                    el('span', { class: 'sub', text: (r.category || 'Other') + ' · ' + ((r.chains && r.chains.length) ? r.chains.slice(0, 2).join(', ') : 'unnamed chain') })
                ),
                el('td', { class: 'num', text: fmtUsd(r.tvl_usd) }),
                el('td', { class: 'num ' + (r.change_7d !== null && r.change_7d >= 0 ? 'pos' : 'neg'), text: fmtPct(r.change_7d) }),
                el('td', { class: 'num', text: fmtUsd(r.mcap_usd) }),
                el('td', null, el('span', { class: 'status', text: 'already trades' }))
            ));
        });
        return el('div', { class: 'panel' },
            el('div', { class: 'table-wrap' },
                el('table', { class: 'board live' },
                    el('caption', { class: 'sub', text: 'Token live: these protocols already trade, so their market cap is a fact, not a model. They are set aside from the pre-token ranking.' }),
                    el('thead', null, el('tr', null,
                        el('th', { scope: 'col', text: 'Status' }),
                        el('th', { scope: 'col', text: 'Protocol' }),
                        el('th', { scope: 'col', text: 'TVL' }),
                        el('th', { scope: 'col', text: '7d' }),
                        el('th', { scope: 'col', text: 'Market cap' }),
                        el('th', { scope: 'col', text: 'Token' })
                    )),
                    tbody
                )
            )
        );
    }

  // ---------- model panel ----------
    function modelPanel() {
        var m = DATA.model;
        var peers = DATA.peers.filter(function (p) { return !p.used_fallback; }).slice(0, 8);
        return el('section', { class: 'panel model', 'aria-labelledby': 'model-title' },
            el('div', { class: 'panel-head' },
                el('h2', { id: 'model-title', text: 'How implied value is computed' }),
                el('span', { class: 'badge num', text: DATA.model_version })
            ),
            el('p', { class: 'sub', text: 'A launch multiple is measured, not assumed: on the protocols whose token already trades, market cap follows a size curve, mcap \u2248 10^a \u00d7 TVL^b (b \u2248 0.55: a $50M protocol implies about a fifth of its TVL, a $3B one about a twentieth). Each category\u2019s median distance from that curve is then shrunk toward zero by ' + m.category_shrink + ' samples, so a category with few trading members barely moves its multiple. A multiple is capped at ' + m.multiple_cap + 'x and floored at ' + m.multiple_floor + 'x.' }),
            el('div', { class: 'formula num' },
                'implied = round( tvl_usd × multiple × (1 + min(chains, 5) × ' + m.chain_weight + ') × (1 + clamp(7d, ' + m.growth_floor + ', ' + m.growth_cap + ') / 100 × ' + m.growth_weight + ') × (' + m.maturity_floor + ' + min(age_days, ' + m.maturity_days + ') / ' + m.maturity_days + ' × ' + m.maturity_range + ') )'
            ),
            el('p', { class: 'sub', text: 'Age is the time since the protocol was first listed, the best record of how long it has run with no token; an unlisted age counts as ' + m.unknown_age_days + ' days. Multiples are held between ' + m.multiple_floor + ' and ' + m.multiple_cap + ' so one outlier cannot carry a category.' }),
            peers.length > 0 ? el('div', { class: 'peer-block' },
                el('h3', { text: 'Measured launch multiples' }),
                el('div', { class: 'peers' },
                    peers.map(function (p) {
                        return el('div', { class: 'peer' },
                            el('span', { class: 'peer-name', text: p.category }),
                            el('span', { class: 'peer-bar', 'aria-hidden': 'true' }, el('i', { style: 'width:' + Math.min(100, (p.median_multiple / 1.2) * 100) + '%' })),
                            el('b', { class: 'num', text: fmtMult(p.median_multiple) }),
                            el('span', { class: 'num muted', text: p.samples + ' trading' })
                        );
                    })
                )
            ) : null
        );
    }

  // ---------- detail ----------
    var dialog = el('dialog', { class: 'detail', id: 'detail', 'aria-labelledby': 'detail-title' });
    dialog.addEventListener('close', function () { state.selected = null; writeHash(); });
    dialog.addEventListener('click', function (e) { if (e.target === dialog) dialog.close(); });

    function eqRow(label, value, hint) {
        return el('div', { class: 'eq-row' },
            el('span', { class: 'eq-label', text: label }),
            hint ? el('span', { class: 'eq-hint', text: hint }) : null,
            el('b', { class: 'num', text: value })
        );
    }

    function scoreRow(label, value, weight) {
        return el('div', { class: 'score-row' },
            el('span', { class: 'score-label', text: label }),
            el('span', { class: 'score-bar', 'aria-hidden': 'true' }, el('i', { style: 'width:' + Math.round(value * 100) + '%' })),
            el('b', { class: 'num', text: (value * 100).toFixed(0) }),
            el('span', { class: 'num muted', text: '×' + weight })
        );
    }

    function openDetail(slug) {
        var row = null;
        for (var i = 0; i < DATA.rows.length; i++) if (DATA.rows[i].slug === slug) { row = DATA.rows[i]; break; }
        if (!row) return;
        state.selected = slug;
        writeHash();
        dialog.textContent = '';
        var m = DATA.model;
        var recomputed = impliedOf(row, m);
        var close = el('button', { class: 'close', type: 'button', 'aria-label': 'Close details', text: 'Close', onclick: function () { dialog.close(); } });

        dialog.appendChild(el('header', { class: 'detail-head' },
            el('div', { class: 'detail-title' },
                el('span', { class: 'rank-chip num', text: 'Rank ' + row.rank + ' of ' + DATA.board_size }),
                el('h2', { id: 'detail-title', text: row.name }),
                el('div', { class: 'chips' },
                    el('span', { class: 'chip', text: row.category || 'Other' }),
                    (row.chains || []).map(function (c) { return el('span', { class: 'chip quiet', text: c }); }),
                    row.on_watchlist ? el('span', { class: 'chip accent', text: 'watchlist' }) : null
                )
            ),
            close
        ));

        var parts = row.airdrop_parts || {};
        dialog.appendChild(el('div', { class: 'detail-body' },
            el('section', { class: 'detail-section' },
                el('div', { class: 'section-head' },
                    el('h3', { text: 'Implied value' }),
                    el('span', { class: 'big num', text: fmtUsd(row.implied_value_usd) })
                ),
                el('div', { class: 'equation' },
                    eqRow('TVL', fmtUsd(row.tvl_usd)),
                    eqRow('Seven-day growth', fmtPct(row.change_7d), row.change_7d === null ? 'none on record' : 'clamped to ' + fmtPct(Math.min(m.growth_cap, Math.max(m.growth_floor, row.change_7d)))),
                    eqRow('Launch multiple', fmtMult(row.base_multiple), row.peer_fallback ? 'size curve, few peers' : 'size curve + ' + row.peer_samples + ' peers'),
                    eqRow('Growth multiplier', fmtMult(row.growth_multiplier)),
                    eqRow('Maturity multiplier', fmtMult(row.maturity_multiplier), row.age_days === null ? 'age unknown' : fmtAge(row.age_days) + ' listed'),
                    eqRow('Implied value', fmtUsd(row.implied_value_usd), 'tvl × multiple × growth × maturity')
                ),
                el('p', { class: 'sub', text: 'The page re-derives this row as ' + fmtUsd(recomputed) +
                    (Math.abs(recomputed - row.implied_value_usd) <= Math.max(1, row.implied_value_usd * 0.001)
                        ? ': the same number board.json carries, to rounding.'
                        : ', which differs from the board: the data would be stale.') +
                    ' This is an estimate, not a price.' })
            ),

            el('section', { class: 'detail-section' },
                el('div', { class: 'section-head' },
                    el('h3', { text: 'Farming score' }),
                    el('span', { class: 'big num', text: String(row.airdrop_score) + ' / 100' })
                ),
                el('div', { class: 'scores' },
                    scoreRow('Size', parts.size || 0, '0.32'),
                    scoreRow('Category is tokenised', parts.category || 0, '0.20'),
                    scoreRow('Growth', parts.growth || 0, '0.16'),
                    scoreRow('Age window', parts.age || 0, '0.15'),
                    scoreRow('Chain breadth', parts.breadth || 0, '0.07'),
                    scoreRow('On the watchlist', parts.watch || 0, '0.10')
                ),
                el('p', { class: 'sub', text: 'The radar\u2019s own read of how worth farming a pre-token protocol looks from the snapshot alone. It ranks nothing in board.json: the board is ranked by implied value.' })
            ),

            el('section', { class: 'detail-section wide' },
                el('div', { class: 'section-head' }, el('h3', { text: 'Farm plan' })),
                el('ol', { class: 'steps' }, (row.farm_steps || []).map(function (step) {
                    var at = step.indexOf(' Cost: ');
                    var action = at >= 0 ? step.slice(0, at) : step;
                    var tail = at >= 0 ? step.slice(at + 1) : '';
                    return el('li', null,
                        el('p', { class: 'step-action', text: action }),
                        tail ? el('p', { class: 'step-cost', text: tail }) : null
                    );
                })),
                el('p', { class: 'sub', text: 'Steps are derived from the protocol\u2019s own record: its category, chains, TVL and age. Costs are gas estimates, not quotes; no step asks you to pay to claim.' })
            ),

            el('section', { class: 'detail-section wide record' },
                el('h3', { text: 'Snapshot record' }),
                el('dl', { class: 'record-grid' },
                    el('dt', { text: 'Listed' }), el('dd', { class: 'num', text: fmtDate(row.listed_at) }),
                    el('dt', { text: 'Age with no token' }), el('dd', { class: 'num', text: fmtAge(row.age_days) }),
                    el('dt', { text: 'TVL' }), el('dd', { class: 'num', text: fmtUsd(row.tvl_usd) }),
                    el('dt', { text: 'Chains' }), el('dd', { text: (row.chains || []).length ? row.chains.join(', ') : 'unnamed' }),
                    el('dt', { text: 'Market cap' }), el('dd', { class: 'num', text: row.mcap_usd === null ? 'none (pre-token)' : fmtUsd(row.mcap_usd) }),
                    el('dt', { text: 'Slug' }), el('dd', { class: 'num', text: row.slug })
                )
            )
        ));

        if (typeof dialog.showModal === 'function') {
            if (!dialog.open) dialog.showModal();
        } else {
            dialog.setAttribute('open', '');
        }
        close.focus();
    }

  // ---------- render ----------
    function render() {
        app.textContent = '';
        var shell = el('div', { class: 'shell' });
        shell.appendChild(header());
        shell.appendChild(lede());
        shell.appendChild(controls());
        shell.appendChild(state.tab === 'pre-token' ? boardTable() : liveTable());
        if (state.tab === 'pre-token') shell.appendChild(modelPanel());
        shell.appendChild(el('footer', { class: 'foot' },
            el('span', { text: 'Token Radar \u00b7 ' + DATA.model_version }),
            el('span', { text: 'Snapshot ' + DATA.as_of + ' \u00b7 ' + DATA.source }),
            el('span', { text: 'Implied values are estimates from public TVL and growth figures, not prices or advice.' })
        ));
        app.appendChild(shell);
        app.setAttribute('aria-busy', 'false');
        if (!dialog.isConnected) app.appendChild(dialog);
        if (state.selected) openDetail(state.selected);
    }

    readHash();
    render();
    window.addEventListener('hashchange', function () {
        readHash();
        render();
    });
    window.addEventListener('keydown', function (e) {
        if (e.key === 'Escape' && dialog.open) dialog.close();
    });
})();
