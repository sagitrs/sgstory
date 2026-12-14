import { forgeBand } from '../engine/forge-overheat.js';
import { button, esc } from './components/primitives.js';
import { worldCopy } from './i18n.js';

const bands = { unbaked: 'cold', rough: 'amber', tempered: 'danger', perfect: 'perfect', overheat: 'overheat' };
const heat = temperature => Math.min(temperature, 21) / 21;
const signed = n => (n > 0 ? '+' : '') + n + '°';

export function forgeCue(view) {
  const { temperature, peek, stoker, remaining } = view;
  return { temperature, room: Math.max(0, 21 - temperature), band: bands[forgeBand(temperature)],
    peek: peek ?? null, armed: !!stoker, remaining: [...remaining].sort((a, b) => a - b) };
}

// Call once after a successful save. A receipt supplies the net change only.
export function planForgeTransition(before, action, after, { pace, reduced = false } = {}) {
  const verb = Array.isArray(action) ? action[0] : action;
  const from = before.temperature, to = after.temperature, delta = to - from;
  const draw = verb === 'mg-coal' || verb === 'mg-quench';
  const raw = draw && after.last?.verb === verb ? after.last.raw ?? null : null;
  const plan = { verb, from, to, delta, raw, modifier: raw === null ? null : delta - raw,
    reduced, durationMs: 0, animations: [], audio: [] };
  const speed = pace === 'fast' ? 0.4 : 1;
  function animate(part, start, end, frames, easing = 'ease-out') {
    if (reduced) return;
    plan.durationMs = Math.max(plan.durationMs, end * speed);
    plan.animations.push({ part, frames, delay: start * speed, duration: (end - start) * speed, easing });
  }
  function sound(id, start) {
    if (!reduced) plan.audio.push({ id, delayMs: start * speed });
  }
  const fade = [{ opacity: 1 }, { opacity: 0 }];
  if (draw) {
    animate('coal', 0, 180, [{ transform: 'translateY(-43px)', opacity: 1 },
      { transform: 'translateY(0)', opacity: 1 }], 'ease-in');
    sound('forge.drop', 0);
    animate('pot', 180, 260, [{ transform: 'translateY(4px)' }, { transform: 'translateY(0)' }]);
    animate('sparks', 180, 260, [{ transform: 'scale(.3)', opacity: 1 }, { transform: 'scale(1.2)', opacity: 0 }]);
  }
  if (delta) {
    const start = draw ? 180 : 0;
    animate('fill', start, start + 160, [from, to].map(t => ({ transform: 'scaleX(' + heat(t) + ')' })));
    animate('glow', start, start + 160, [from, to].map(t => ({ opacity: heat(t) })));
  }
  if (draw && from < 21 && to === 21) {
    animate('hammer', 260, 420, [{ transform: 'rotate(50deg)', opacity: 1 },
      { transform: 'rotate(0)', opacity: 1 }], 'ease-in');
    animate('stamp', 420, 510, [{ opacity: 0 }, { opacity: 1 }]);
    sound('forge.hammer', 260);
    animate('steam', 420, 680, [{ transform: 'translateY(0)', opacity: 1 },
      { transform: 'translateY(-28px)', opacity: 0 }]);
    sound('forge.steam', 420);
  } else if (draw && to > 21) {
    animate('fragments', 260, 540, [{ transform: 'scale(.4)', opacity: 1 },
      { transform: 'scale(1.6) translateY(12px)', opacity: 0 }]);
    animate('embers', 260, 540, fade);
  } else if (verb === 'mg-vent' || verb === 'mg-quench') {
    const start = draw ? 260 : 0;
    animate('steam', start, start + 260, fade);
    sound('forge.steam', start);
  }
  return plan;
}

// The rendered stage is already the final frame. Cancelling exposes it immediately.
export function playForgeTimeline({ root, plan, audio, signal }) {
  const owner = new AbortController(), running = [];
  function cancel() {
    if (owner.signal.aborted) return;
    signal?.removeEventListener('abort', cancel);
    owner.abort();
    for (const animation of running) animation.cancel();
    running.length = 0;
  }
  if (signal?.aborted || plan.reduced || !root || globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return cancel;
  signal?.addEventListener('abort', cancel, { once: true });
  try {
    for (const { part, frames, ...timing } of plan.animations) {
      const node = root.querySelector(`[data-forge-fx="${part}"]`);
      if (!node?.animate) continue;
      const fill = ['glow', 'fill', 'stamp', 'embers'].includes(part) ? 'backwards' : 'none';
      running.push(node.animate(frames, { ...timing, fill }));
    }
    for (const { id, delayMs } of plan.audio) audio?.play(id, { delayMs, signal: owner.signal, reduced: plan.reduced });
  } catch {
    cancel();
  }
  return cancel;
}

function kiln({ temperature, band }) {
  const hot = temperature >= 17;
  return `<svg class="forge-kiln" viewBox="0 0 224 116" aria-hidden="true" fill="none" stroke-linejoin="round">
    <ellipse cx="111" cy="104" rx="99" ry="8" fill="#120e10"/>
    <path d="M7 95H217M22 100H202" stroke="#755044"/>
    <g data-forge-fx="pot">
      <path d="M26 52H102L91 90L81 96H47L37 90Z" fill="#442f30" stroke="#df9870" stroke-width="2"/>
      <path d="M33 58L44 88L57 92L51 59M94 58L84 88L71 92L77 59" fill="#231d23"/>
      <path d="M30 69H98M36 86H92" stroke="#a97050" stroke-width="4"/>
      <ellipse cx="64" cy="52" rx="42" ry="10" fill="#221719" stroke="#f5b878" stroke-width="3"/>
      <g data-forge-fx="embers">
        <g data-forge-fx="glow" opacity="${heat(temperature)}">
          <ellipse cx="64" cy="52" rx="36" ry="7" fill="#ff701d"/>
          <path d="M39 52Q34 43 46 29Q46 40 54 42Q50 26 68 13Q64 32 78 35L84 26Q95 46 86 52Z" fill="#ff963f"/>
          <path d="M52 54Q55 49 64 35L77 54Z" fill="#fff0a1"/>
        </g>
      </g>
      ${hot ? '<path d="M50 61L60 72L55 75L68 91L65 79L76 75L65 62" stroke="#ffad52" stroke-width="2"/>' : ''}
    </g>
    <path data-forge-fx="coal" opacity="0" d="M52 46L65 37L77 44L72 55L56 54Z" fill="#33242a" stroke="#ffcb7e"/>
    <path data-forge-fx="sparks" opacity="0" d="M17 34L28 42M40 13L46 24M87 10L82 20M111 29L100 37" stroke="#ffea98" stroke-width="3"/>
    <path d="M113 66H211L206 76H192L185 88L200 96V101H141V96L156 88L149 77Q122 79 113 66Z" fill="#584642" stroke="#d9ad82" stroke-width="2"/>
    <path d="M116 67H208L203 72H127Z" fill="#ffdbad"/>
    ${band === 'perfect' ? `<path d="M138 63L146 49H187L198 63Z" fill="#ffb23f" stroke="#fff2bc" stroke-width="2"/>
      <path data-forge-fx="stamp" d="M161 53H173V56H169V61H165V56H161Z" fill="#6b321e"/>` : ''}
    ${band === 'overheat' ? `<path d="M134 64L148 54L152 64M162 64L179 49L183 64M189 64L197 56L201 64" fill="#947e70"/>
      <path data-forge-fx="fragments" opacity="0" d="M133 45L143 50L140 40M166 35L171 25L178 40M191 42L205 35L200 47" fill="#ff9441"/>` : ''}
    <g data-forge-fx="hammer" opacity="0">
      <path d="M167 37H220" stroke="#b77a50" stroke-width="7"/>
      <path d="M153 24H180V49H153Z" fill="#96867d" stroke="#ffdbb5" stroke-width="2"/>
    </g>
    <path data-forge-fx="steam" opacity="0" d="M145 60C124 45 163 43 143 26M166 55C150 49 181 34 162 24M190 59C171 42 206 42 189 31" stroke="#fff2df" stroke-width="5" stroke-linecap="round"/>
  </svg>`;
}

function gauge(temperature, zh) {
  return `<div class="forge-scale" role="img" aria-label="${zh ? '刻度' : 'Scale'} 0, 14, 17, 21°">
    <i data-forge-fx="fill" style="transform:scaleX(${heat(temperature)})"></i>
    ${[0, 14, 17, 21].map(t => `<span style="left:${100 * t / 21}%">${t}</span>`).join('')}
  </div>`;
}

export function forgeStageMarkup(view, locale = 'en', { plan } = {}) {
  const zh = locale === 'zh', label = (en, cn) => zh ? cn : en;
  const receipt = !view.phase;
  const cue = forgeCue(receipt ? { temperature: view.temperature, remaining: [] } : view);
  const { temperature, band, room, armed, remaining, peek } = cue;
  const risk = { cold: label('Unbaked', '生坯'), amber: label('Rough', '粗锻'), danger: label('Tempered', '成品'),
    perfect: label('Perfect', '完美'), overheat: label('Scrap', '过热废料') }[band];
  const last = plan && ['mg-coal', 'mg-quench', 'mg-vent'].includes(plan.verb) ? plan : view.last;
  const vent = last?.verb === 'mg-vent' ? label('Vent', '泄压') : '';
  const technique = last?.verb === 'mg-quench' ? label('Quench', '急冷') : vent;
  // A reloaded vent at zero may have removed fewer than six degrees.
  const cooled = temperature ? (temperature + 6) + '° → ' + temperature + '°' : '0°';
  const change = last?.delta == null ? (vent && vent + ' · ' + cooled) : [
    technique,
    last.raw == null ? '' : `${label('Coal', '炭')} ${last.raw}° · ${label('Mod', '修正')} ${signed(last.delta - last.raw)}`,
    `${temperature - last.delta}° → ${temperature}° (${signed(last.delta)})`,
  ].filter(Boolean).join(' · ');
  const take = view.phase === 'play' && temperature === 21;
  const upgrade = temperature >= 17 && temperature < 21 && !!view.upgrades?.length;
  const next = temperature < 14 ? '14–16° · 4' : temperature < 17 ? '17–20° · 9' :
    temperature < 21 ? '21° · ' + (upgrade ? 9 : 17) : '>21° · 2';
  const bonus = take && view.upgrades.length ? label(' + upgrade', ' + 升级') : '';
  const result = view.outcome === 'forfeit' ? label('Forfeited', '已离桌') : risk;
  return `<section class="forge-stage forge-table" data-heat="${band}">
    <div class="forge-readout">${kiln(cue)}
      <div><strong class="forge-temperature">${temperature}°</strong>
        <div class="forge-band">${temperature >= 17 ? '⚠ ' : ''}${result} · ${view.gold}${label('G', ' 金')}${bonus}</div>
        <b>${label('Room for ', '还能承受 ')}${room}°</b>
        ${take ? `<strong class="forge-now">${label('Take Out Now', '现在出炉')}</strong>` : ''}
      </div>
    </div>
    ${gauge(temperature, zh)}
    ${receipt ? '' : `<div class="forge-fuel">
      ${button('forge-back', '◆', `aria-label="${label('Add coal', '添炭')}" aria-disabled="${!view.legal.includes('mg-coal')}"`)}
      <div>${label('Remaining', '剩余炭值')}<div class="forge-values">${remaining.map(n => '+' + n).join('  ') || '—'}</div></div>
      <div class="forge-next">${next}${label('G', ' 金')}${upgrade ? label(' + upgrade', ' + 升级') : ''}</div>
    </div>
    <div class="forge-preview">${armed ? label('Stoker +2°', '鼓风 +2°') : label('Stoker idle', '未鼓风')}
      ${peek == null ? label('· Next lump of coal: unknown', '· 下一块炭：未知') : `<mark>${label('Next coal', '下一块炭')} +${peek}° → ${temperature + peek + (armed ? 2 : 0)}°</mark>`}
    </div>
    <small>${label('Room excludes Stoker, Vent and Quench.', '余量未计鼓风、泄压与急冷。')}</small>`}
    <div class="forge-change">${change}</div>
  </section>`;
}

// Insert in the host's nav. forge-claim opens the existing dismissible sheet.
export function forgeClaimActions(view, locale, host) {
  if (view.phase !== 'claim') return '';
  const zh = locale === 'zh', tavern = host?.kind === 'tavern';
  const inspect = button('forge-claim', tavern ? (zh ? '查看样张' : 'Samples') :
    (zh ? '选择升级' : 'Choose upgrade'), 'aria-haspopup="dialog"');
  const skip = button('forge-skip', tavern ? (zh ? '收工' : 'Finish') :
    (zh ? `只领 ${view.gold} 金` : `Take ${view.gold}G only`));
  return tavern ? skip + inspect : inspect + skip;
}

// The host still owns confirmation, persistence and projection.
export function forgeClaimCommand(view, control) {
  if (view.phase !== 'claim' || !view.legal.includes('mg-claim')) return null;
  if (control === 'forge-skip') return ['mg-claim', 'skip'];
  const match = /^forge-award-(0|[1-9]\d*)$/.exec(control);
  const card = match && view.upgrades[Number(match[1])];
  return card ? ['mg-claim', card.instanceId] : null;
}

// Drop-in body for the chooser and its second (confirmation) sheet.
// Inject VIEW's formatCardRules so the package need not load the run model.
export function forgeUpgradeMarkup(upgrades, locale, index, formatRules) {
  const zh = locale === 'zh';
  const name = (def, rank) => esc(worldCopy(locale, def) ?? def.name) + (rank == null ? '' : ' +' + rank);
  if (index === undefined) {
    return `<div class="forge-upgrades">${upgrades.map(({ before, after, forgeRankBefore, forgeRankAfter }, i) =>
      button('forge-upgrade-' + i, `${name(before, forgeRankBefore)} → ${name(after, forgeRankAfter)} #${i + 1}`)).join('')}</div>`;
  }
  const { before, after, forgeRankBefore, forgeRankAfter, cost = 0 } = upgrades[index];
  const face = (def, rank, title) => `<section><h3>${title}</h3><strong>${name(def, rank)}</strong>
    <p>${zh ? '能量' : 'Energy'} ${esc(def.cost ?? 0)}</p>
    <p>${esc(formatRules?.(def, [before, after], locale) ?? def.description)}</p></section>`;
  return `<p>${zh ? '升级费用' : 'Upgrade cost'} ${esc(cost)}${zh ? ' 金' : 'G'}</p>
    <div class="forge-upgrade-detail reward-detail">${face(before, forgeRankBefore, zh ? '当前' : 'Current')}
    ${face(after, forgeRankAfter, zh ? '升级后' : 'Upgraded')}</div>`;
}
