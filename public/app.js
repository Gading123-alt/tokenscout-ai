// TokenScout AI dashboard — renders data/latest.json produced by the agent.

const fmtUsd = (n) => {
  if (n == null || !Number.isFinite(n)) return '—';
  if (n >= 1000) return '$' + n.toLocaleString('en-US', { maximumFractionDigits: 0 });
  if (n >= 1) return '$' + n.toFixed(2);
  return '$' + n.toPrecision(2);
};
const fmtPct = (n) => (n == null || !Number.isFinite(n)) ? '—'
  : `<span class="${n >= 0 ? 'pos' : 'neg'}">${n >= 0 ? '+' : ''}${n.toFixed(1)}%</span>`;
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

let tokens = [];

async function load() {
  const res = await fetch('data/latest.json', { cache: 'no-store' });
  const report = await res.json();
  tokens = report.tokens || [];

  document.getElementById('scanMeta').innerHTML =
    `Last scan: <b>${esc(new Date(report.generatedAt).toLocaleString())}</b><br>` +
    `Discovery: CoinGecko on-chain API · Verification: Solana RPC`;

  const s = report.stats || {};
  document.getElementById('stats').innerHTML = [
    [s.candidatesFound ?? tokens.length, 'candidates scanned'],
    [s.fullyVerified ?? 0, 'verified on-chain'],
    [s.strong ?? 0, 'STRONG'],
    [s.watch ?? 0, 'WATCH'],
    [s.avoid ?? 0, 'AVOID'],
  ].map(([v, l]) => `<div class="stat"><b>${v}</b><span>${l}</span></div>`).join('');

  const tbody = document.querySelector('#tokenTable tbody');
  tbody.innerHTML = tokens.map((t, i) => `
    <tr data-idx="${i}">
      <td>${i + 1}</td>
      <td><div class="token-cell">
        ${t.imageUrl ? `<img src="${esc(t.imageUrl)}" alt="" loading="lazy" onerror="this.remove()">` : ''}
        <div><span class="sym">${esc(t.symbol)}</span><span class="nm">${esc(t.name)}</span></div>
      </div></td>
      <td class="score">${t.score.total}</td>
      <td><span class="chip ${t.score.verdict}">${t.score.verdict}</span></td>
      <td>${fmtUsd(t.priceUsd)}</td>
      <td>${fmtUsd(t.reserveUsd)}</td>
      <td>${fmtUsd(t.volumeUsd?.h24)}</td>
      <td>${fmtPct(t.priceChangePct?.h24)}</td>
      <td>${t.ageHours == null ? '—' : t.ageHours + 'h'}</td>
      <td>${t.onchain?.txPerHour ?? '—'}</td>
      <td>${t.score.flags.length ? `<span class="flag-dot">${t.score.flags.length}</span>` : '<span class="flag-dot none">✓</span>'}</td>
    </tr>`).join('');

  tbody.querySelectorAll('tr').forEach((row) => {
    row.addEventListener('click', () => {
      tbody.querySelectorAll('tr').forEach((r) => r.classList.remove('selected'));
      row.classList.add('selected');
      showDetail(tokens[Number(row.dataset.idx)]);
    });
  });
  if (tokens.length) { tbody.querySelector('tr').classList.add('selected'); showDetail(tokens[0]); }
}

function bar(label, value, max) {
  const pct = Math.max(0, Math.min(100, (value / max) * 100));
  return `<div class="bar-row"><div class="lbl"><span>${label}</span><span>${value} / ${max}</span></div><div class="bar"><i style="width:${pct}%"></i></div></div>`;
}

function authText(v) {
  if (v === null) return '<span class="ok">revoked ✓</span>';
  if (v === undefined) return '<span class="warn">not checked</span>';
  return '<span class="bad">ACTIVE ⚠</span>';
}

function showDetail(t) {
  const c = t.score.components;
  const el = document.getElementById('detail');
  el.innerHTML = `
    <h2>${esc(t.name)} <span style="color:var(--muted)">(${esc(t.symbol)})</span></h2>
    <div class="sub">Mint: ${esc(t.mintAddress)}<br>Pool: ${esc(t.poolAddress)}${t.dexId ? ` · DEX: ${esc(t.dexId)}` : ''}</div>
    <div class="big-score">${t.score.total}<span style="font-size:15px;color:var(--muted)"> / 100</span> <span class="chip ${t.score.verdict}">${t.score.verdict}</span></div>
    ${bar('Liquidity', c.liquidity, 25)}
    ${bar('Volume momentum', c.momentum, 20)}
    ${bar('Pool age', c.age, 15)}
    ${bar('On-chain activity', c.activity, 20)}
    ${bar('Holder & authority safety', c.safety, 20)}
    ${t.score.capsApplied.length ? `<p class="warn">Caps applied: ${esc(t.score.capsApplied.join('; '))}</p>` : ''}
    <dl class="kv">
      <dt>Mint authority</dt><dd>${authText(t.onchain.mintAuthority)}</dd>
      <dt>Freeze authority</dt><dd>${authText(t.onchain.freezeAuthority)}</dd>
      <dt>Top-10 holder share</dt><dd>${t.onchain.top10SharePct == null ? '—' : t.onchain.top10SharePct + '%'}</dd>
      <dt>On-chain activity</dt><dd>${t.onchain.txPerHour == null ? '—' : t.onchain.txPerHour + ' tx/h (sample ' + (t.onchain.activitySampleSize ?? 0) + ')'}</dd>
      <dt>Reserve / liquidity</dt><dd>${fmtUsd(t.reserveUsd)}</dd>
      <dt>Volume 24h</dt><dd>${fmtUsd(t.volumeUsd?.h24)} (${t.txns24h?.buys ?? 0} buys / ${t.txns24h?.sells ?? 0} sells)</dd>
      <dt>FDV</dt><dd>${fmtUsd(t.fdvUsd)}</dd>
      <dt>CoinGecko listed</dt><dd>${t.coingecko.listed ? '<span class="ok">yes</span>' : t.coingecko.listed === false ? 'no' : 'not checked'}</dd>
    </dl>
    ${t.score.flags.length ? t.score.flags.map((f) => `<div class="flag ${esc(f.severity)}"><b>${esc(f.code)} · ${esc(f.severity)}</b>${esc(f.message)}</div>`).join('') : '<p class="ok">No risk flags.</p>'}
    <div class="links">
      ${t.links.coingecko ? `<a href="${esc(t.links.coingecko)}" target="_blank" rel="noopener">CoinGecko</a>` : ''}
      <a href="${esc(t.links.geckoterminal)}" target="_blank" rel="noopener">GeckoTerminal</a>
      <a href="${esc(t.links.solscan)}" target="_blank" rel="noopener">Solscan</a>
    </div>`;
}

load().catch((err) => {
  document.getElementById('scanMeta').textContent = 'Failed to load scan data: ' + err.message;
});
