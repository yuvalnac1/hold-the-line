import { DECK_SIZE, STARTER_UNLOCKS, CONFIG, spellSide, cardKind, ALL_CARDS, BUNKER_LEVELS, BUNKER_GEAR, bunkerStats, DEV_MENU_ENABLED } from './config.js';
import { lanePoint, BUILD_TILES, LANES, LANE_NAMES, distToLane, W, H, HALF, GATES, ARENAS, LANE_LEN_WORD, nearestLane } from './arena.js';
import { bunkerHitDamage, defStats, TARGET_MODES } from './sim.js';
import {
  progress, save, unlockedCards, xpIntoLevel, validHand, fillHand, GROUPS, cardGroup,
  cardPrice, cardLevel, upgradePrice, buyCard, upgradeCard, cardBonusText, MAX_CARD_LEVEL,
  bunkerUpgradePrice, upgradeBunker, arenaUnlocked,
} from './progress.js';

const $ = (html) => { const t = document.createElement('template'); t.innerHTML = html.trim(); return t.content.firstElementChild; };
const FIELD_ORDER = ['defence', 'magic', 'attack'];
const GROUP_LABEL = { attack: 'Attack', defence: 'Defense', magic: 'Magic' };
const GROUP_CLS = { attack: 'atk', defence: 'def', magic: 'mag' };
const rowsHtml = (cls) => FIELD_ORDER.map(g => `<div class="deck-row"><div class="deck-label ${GROUP_CLS[g]}">${GROUP_LABEL[g]}</div><div class="${cls}" data-g="${g}"></div></div>`).join('');
const fmtTime = s => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

const SPECIAL = {
  skeleton: 'Pushes slower allies ahead of it.', zombie: 'Fast runner.', bats: 'Comes as a swarm of 5.',
  pumpkin: 'Bursts into 3 Pumpkin Imps.', gargoyle: 'Stone skin blocks the first 3 hits.',
  ghost: 'Invisible — seen by Sniper L2, Drone L2, upgraded bunker searchlights, explosions and Flare.', mummy: 'Regenerates unless burning.',
  golem: 'Only heavy weapons hurt it. Send Skeletons behind it for a speed boost.', horseman: 'When the horse falls, the rider keeps walking.',
  dragon: 'Boss. Breaks into 4 Stone Gargoyles.',
};
function spellTarget(id) {
  const attack = spellSide(id) === 1;
  const lane = CONFIG.sabotage[id].target.endsWith('Lane');
  return attack
    ? {side:'away', short:'Attack', label:lane ? 'Choose a glowing path →' : 'Play on the right →'}
    : {side:'home', short:'Defense', label:lane ? '← Choose a glowing path' : '← Play on the left'};
}
function spellEffect(id, game) {
  const spell = CONFIG.sabotage[id];
  const scale = 1 + 0.15 * (game.cardLevel(0, id) - 1);
  const amount = Math.round(spell.strength * scale);
  const effect = {
    fog:'Hide your attackers in fog', emp:'Disable enemy machines', raise:`Revive your next ${amount} fallen troops`,
    vigor:`+${Math.round(100 * spell.strength * scale)}% health for active attackers`,
    warcry:`+${Math.round(100 * spell.strength * scale)}% defender damage`,
    shield:`Block ${amount} bunker damage`, flare:'Clear enemy spells and reveal ghosts', freeze:'Freeze incoming attackers',
  }[id];
  return effect + (spell.duration ? ` · ${+(spell.duration * scale).toFixed(1)}s` : '');
}
function battleTip(id, game) {
  if (CONFIG.sabotage[id]) return `${spellEffect(id,game)}<br>${spellTarget(id).label}`;
  return CONFIG.defenders[id]?.role || ({
    skeleton:'Cheap squad support', zombie:'Fast runner', bats:'Five flying attackers',
    pumpkin:'Splits into three imps', gargoyle:'Blocks three hits', ghost:'Invisible until spotted',
    mummy:'Regenerates health', golem:'Armoured against light weapons',
    horseman:'Rider fights on after the horse falls', dragon:'Flying boss that splits into gargoyles',
  })[id];
}
export function cardInfo(id, game = null) {
  const k = cardKind(id);
  if (k === 'undead') { const c = CONFIG.undead[id]; return `<b>${c.name}</b> · ${c.cost} soul · Health ${game ? +(c.health * game.hpMult() * game.undeadPower(0, id)).toFixed(1) : c.health}${c.swarmCount ? '×' + c.swarmCount : ''} · Speed ${game ? +(c.speed * game.speedMult()).toFixed(1) : c.speed} · Bunker dmg ${game ? game.bunkerDamage(id) : bunkerHitDamage(id)} — ${SPECIAL[id] || ''}`; }
  if (k === 'defender') { const c = CONFIG.defenders[id], s = c.levels[0]; return `<b>${c.name}</b> · ${s.cost} soul · ${c.role}. Dmg ${s.damage} · Range ${s.range} · ${s.fireRate}/s${s.heavy ? ' · Heavy' : ''}${c.max === 1 ? ' · Max 1' : ''}`; }
  const c = CONFIG.sabotage[id]; return `<b>${c.name}</b> · ${c.cost} soul · ${c.desc}. Cooldown ${c.cooldown}s.`;
}
function escapeHtml(t) { return String(t).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
function cardName(id) { const k = cardKind(id); return (k === 'undead' ? CONFIG.undead : k === 'defender' ? CONFIG.defenders : CONFIG.sabotage)[id].name; }

export class UI {
  constructor(app) {
    this.app = app;
    this.root = document.getElementById('ui');
    this.portraits = {};
    this.drag = null;
    this.panel = null;
    this.hints = [];
  }
  clear() {
    this.app.view?.guideCard(null);
    this.guideId = null;
    this.cancelSwap = null;
    this.rowObserver?.disconnect();
    if (this.refit) window.removeEventListener('resize', this.refit);
    this.refit = null;
    this.root.innerHTML = ''; this.panel = null;
    // these live on <body>, not in the UI root, so remove them explicitly
    this.hideAimTip(); this.hideCardTip?.();
    document.querySelectorAll('body > .drag-tip, body > .drag-ghost, body > .hint').forEach(e => e.remove());
    this.drag = null; this.armed = null; this.squad = null;
    this.app.view?.clearPreview?.();
  }

  cardEl(id, cost = null, showLevel = true) {
    const k = cardKind(id);
    const src = this.portraits[id] || '';
    const lv = cardLevel(id);
    const el = $(`<div class="card ${k}" data-id="${id}">
      <img src="${src}" class="${src.startsWith('data:') ? '' : 'art'}" alt="">
      <div class="name">${cardName(id)}</div>
      <div class="cost"><span>${cost ?? this.baseCost(id)}</span></div>
      ${showLevel && unlockedCards().includes(id) ? `<div class="lvl-badge l${lv}">Lv ${lv}</div>` : ''}
      <div class="frame"></div></div>`);
    return el;
  }
  // Scale a menu screen's content so it always fits the window — no scrolling.
  // `layouts` (optional): functions that rearrange the content; the one giving the biggest fit wins.
  fitScreen(el, layouts = null) {
    const inner = el.querySelector('.fit'); if (!inner) return;
    const zoomFor = () => {
      inner.style.zoom = 1;
      const shop = el.classList.contains('shop');
      const bottom = el.querySelector('.shop-tut')?.offsetHeight || 0;
      const availH = innerHeight - 78 - (bottom ? bottom + 22 : 0);
      const availW = innerWidth - (shop ? 36 : 150);
      return Math.min(1.2, availH / inner.scrollHeight, availW / inner.scrollWidth);
    };
    const doFit = () => {
      if (!inner.isConnected) { window.removeEventListener('resize', doFit); return; }
      let z;
      if (layouts) {
        let best = 0, bz = -1;
        layouts.forEach((apply, k) => { apply(); const zz = zoomFor(); if (zz > bz) { bz = zz; best = k; } });
        layouts[best](); z = zoomFor();
      } else z = zoomFor();
      inner.style.zoom = Math.max(0.45, z).toFixed(3);
    };
    doFit();
    requestAnimationFrame(doFit);
    window.addEventListener('resize', doFit);
    this.refit = doFit;
  }
  coinsChip() { return `<div class="chip coins stroke">🪙 <span>${progress.coins}</span></div>`; }
  topBar(back) {
    const { into, need } = xpIntoLevel();
    const el = $(`<div class="topbar">
      ${back ? '<button class="btn small grey" data-a="back">‹ Home</button>' : `<div class="profile-chip" data-a="chip"><div class="avatar"><img src="${this.portraits[progress.avatar] || ''}"><div class="badge stroke">${progress.level}</div></div><div><div class="pname">${escapeHtml(progress.name)}</div><div class="team-home">${escapeHtml(progress.team)}</div><div class="xpbar"><div style="width:${Math.round(into / need * 100)}%"></div></div></div></div>`}
      <div class="spacer"></div>${this.coinsChip()}</div>`);
    const b = el.querySelector('[data-a=back]'); if (b) b.onclick = () => { this.app.audio.play('click'); this.showHome(); };
    const pc = el.querySelector('[data-a=chip]'); if (pc) pc.onclick = () => { this.app.audio.play('click'); this.showProfile(); };
    return el;
  }
  baseCost(id) { const k = cardKind(id); return k === 'undead' ? CONFIG.undead[id].cost : k === 'defender' ? CONFIG.defenders[id].levels[0].cost : CONFIG.sabotage[id].cost; }

  // ================= TITLE =================
  showTitle() {
    this.clear();
    this.screen = 'title';
    const el = $(`<div class="screen menu-screen title-screen${this.titleArt ? ' has-art' : ''}"${this.titleArt ? ` style="--title-art:url('${this.titleArt}')"` : ''}>
      <div class="title">HOLD THE LINE</div>
      <div class="subtitle">Undead vs. the last bunker</div>
      <button class="btn big" data-a="play">▶ Play</button>
    </div>`);
    el.querySelector('[data-a=play]').onclick = () => {
      this.app.audio.init(); this.app.audio.play('click');
      if (!progress.tutorialDone) { this.app.startTutorial(); return; }   // first launch: the tutorial comes first
      this.app.audio.startMenuMusic?.(); this.showHome();
    };
    this.root.appendChild(el);
    this.addCornerButtons();
  }
  refreshArt() { if (this.screen === 'title') this.showTitle(); }

  // ================= HOME =================
  showHome() {
    this.clear();
    this.screen = 'home';
    const hand = fillHand(progress.hand);
    const el = $(`<div class="screen home">
      <div class="home-mid">
        <button class="btn big" data-a="battle">⚔ Battle!</button>
      </div>
      <div class="home-nav">
        <button class="navbtn" data-a="shop"><span>🛒</span>Shop</button>
        <button class="navbtn" data-a="deck"><span>🃏</span>Deck</button>
        <button class="navbtn" data-a="profile"><span>🎖</span>Profile</button>
        <button class="navbtn" data-a="tutorial"><span>❓</span>Tutorial</button>
      </div>
      <div class="deck-panel">${rowsHtml('deck-cards')}</div>
    </div>`);
    el.prepend(this.topBar(false));
    for (const id of hand) el.querySelector(`.deck-cards[data-g=${cardGroup(id)}]`).appendChild(this.cardEl(id));
    for (const row of el.querySelectorAll('.deck-cards:empty')) row.parentElement.remove();
    el.querySelectorAll('.deck-cards').forEach(r => r.onclick = () => { this.app.audio.play('click'); this.showDeck(); });
    el.querySelector('[data-a=battle]').onclick = () => {
      this.app.audio.init(); this.app.audio.play('click'); progress.hand = hand; save();
      if (!progress.tutorialDone) this.app.startTutorial(); else this.app.startMatch(hand);
    };
    const nav = el.querySelector('.home-nav');
    nav.querySelector('[data-a=tutorial]').onclick = () => { this.app.audio.play('click'); this.app.startTutorial(); };
    nav.querySelector('[data-a=shop]').onclick = () => { this.app.audio.play('click'); this.showShop(); };
    nav.querySelector('[data-a=deck]').onclick = () => { this.app.audio.play('click'); this.showDeck(); };
    nav.querySelector('[data-a=profile]').onclick = () => { this.app.audio.play('click'); this.showProfile(); };
    this.root.appendChild(el);
    this.addCornerButtons();
  }

  // ================= DECK (hand) =================
  showDeck() {
    this.clear();
    this.screen = 'deck';
    let hand = fillHand(progress.hand);
    const owned = new Set(unlockedCards());
    const el = $(`<div class="screen hand-screen collection">
      <h2>Your deck <span class="deck-count ready">${hand.length} / ${DECK_SIZE}</span></h2>
      <div class="card-info" aria-live="polite"></div>
      <div class="shelves">${FIELD_ORDER.map(g => `<section class="shelf ${GROUP_CLS[g]}">
        <div class="rack equipped"><div class="pool-label">${GROUP_LABEL[g]} <small></small></div>
          <div class="hand-slots" data-g="${g}" aria-label="${GROUP_LABEL[g]} in deck"></div></div>
        <div class="rack reserves"><div class="pool-label">Collection</div>
          <div class="pool" data-p="${g}" aria-label="${GROUP_LABEL[g]} collection"></div></div>
      </section>`).join('')}</div>
    </div>`);
    el.prepend(this.topBar(true));
    const info = el.querySelector('.card-info');
    let selected = null;
    const instructions = () => {
      if (!selected) {
        info.innerHTML = 'Choose a card on either side, then its replacement. &nbsp; <span class="deck-mix">Suggested mix · 5 Attack · 4 Defense · 3 Magic</span>';
        return;
      }
      const name = '<b>' + cardName(selected) + '</b>';
      info.innerHTML = hand.includes(selected)
        ? `Replace ${name} with a card from your collection.`
        : `Choose a card in your deck to replace with ${name}.`;
      info.innerHTML += ' <button class="cancel-swap">Cancel</button>';
      info.querySelector('button').onclick = () => select(null);
    };
    const select = id => {
      selected = id;
      el.classList.toggle('pick-out', !!id && !hand.includes(id));
      el.classList.toggle('pick-in', !!id && hand.includes(id));
      for (const card of el.querySelectorAll('.card:not(.locked)')) {
        const active = card.dataset.id === id;
        card.classList.toggle('swap-selected', active);
        card.setAttribute('aria-pressed', String(active));
      }
      instructions();
    };
    this.cancelSwap = () => select(null);
    const choose = id => {
      this.app.audio.play('click');
      if (!owned.has(id)) return this.showShop('cards', id);
      if (!selected || hand.includes(selected) === hand.includes(id)) {
        select(id === selected ? null : id);
        return;
      }
      const [outgoing, incoming] = hand.includes(id) ? [id, selected] : [selected, id];
      hand = validHand(hand.map(c => c === outgoing ? incoming : c));
      progress.hand = hand;
      save();
      select(null);
      render();
      refreshRows();
      const added = el.querySelector(`.hand-slots [data-id="${incoming}"]`);
      added.scrollIntoView({block:'nearest', inline:'nearest'});
      added.focus({preventScroll:true});
      info.innerHTML = `<b>${cardName(incoming)}</b> replaced ${cardName(outgoing)}. Deck saved.`;
    };
    const render = () => {
      const offsets = [...el.querySelectorAll('.hand-slots,.pool')].map(row => [row, row.scrollLeft]);
      for (const [row] of offsets) row.replaceChildren();
      const outside = ALL_CARDS.filter(id => !hand.includes(id)).sort((a,b) => Number(owned.has(b)) - Number(owned.has(a)));
      for (const id of [...hand, ...outside]) {
        const group = cardGroup(id);
        const row = el.querySelector(hand.includes(id) ? `.hand-slots[data-g="${group}"]` : `.pool[data-p="${group}"]`);
        const card = this.cardEl(id);
        const locked = !owned.has(id);
        if (locked) {
          card.classList.add('locked');
          card.appendChild($(`<div class="lock">🔒<br>🪙 ${cardPrice(id)}</div>`));
        } else card.setAttribute('aria-pressed','false');
        card.tabIndex = 0;
        card.setAttribute('role','button');
        card.setAttribute('aria-label', cardName(id) + (locked ? ', buy in shop' : hand.includes(id) ? ', in deck' : ', collection'));
        card.onclick = () => choose(id);
        card.onkeydown = e => {
          if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); if (!e.repeat) choose(id); }
        };
        card.onmouseenter = () => {
          if (!selected) info.innerHTML = (locked ? 'Buy in the shop. ' : '') + cardInfo(id);
        };
        card.onmouseleave = () => { if (!selected) instructions(); };
        row.appendChild(card);
      }
      for (const [row, left] of offsets) {
        if (row.dataset.g) row.parentElement.querySelector('small').textContent = row.children.length + ' in deck';
        if (!row.children.length) row.textContent = row.dataset.g ? 'None equipped' : 'All equipped';
        row.scrollLeft = left;
      }
    };
    instructions();
    render();
    this.root.appendChild(el);
    const refreshRows = this.setupRows(el);
    this.addCornerButtons();
  }

  setupRows(el) {
    const rows = new Map();
    const update = row => {
      const {prev, next} = rows.get(row);
      const end = row.scrollWidth - row.clientWidth;
      prev.disabled = row.scrollLeft <= 1;
      next.disabled = row.scrollLeft >= end - 1;
      prev.hidden = next.hidden = end <= 1;
    };
    this.rowObserver = new ResizeObserver(entries => entries.forEach(e => update(e.target)));
    for (const row of el.querySelectorAll('.hand-slots,.pool,.shop-grid')) {
      const shelf = row.closest('.shelf');
      const label = row.getAttribute('aria-label') || shelf.querySelector('.pool-label').textContent;
      row.tabIndex = 0;
      row.setAttribute('aria-label', label);
      const arrow = (dir, text) => {
        const button = $(`<button class="browse">${text}</button>`);
        button.setAttribute('aria-label', (dir < 0 ? 'Previous ' : 'More ') + label);
        button.onclick = () => row.scrollBy({left: dir * row.clientWidth * .85, behavior: 'smooth'});
        return button;
      };
      const prev = arrow(-1, '‹'), next = arrow(1, '›');
      row.before(prev);
      row.after(next);
      rows.set(row, {prev, next});
      row.onscroll = () => update(row);
      row.addEventListener('wheel', e => {
        if (e.ctrlKey || e.shiftKey || Math.abs(e.deltaX) >= Math.abs(e.deltaY) || row.scrollWidth <= row.clientWidth) return;
        e.preventDefault();
        row.scrollLeft += e.deltaY * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? row.clientWidth : 1);
      }, {passive:false});
      this.rowObserver.observe(row);
      update(row);
    }
    return () => rows.forEach((_, row) => update(row));
  }

  // ================= SHOP =================
  showShop(tab = this.shopTab || 'cards', focusId = null) {
    this.clear();
    this.screen = 'shop';
    this.shopTab = tab;
    const un = unlockedCards();
    const el = $(`<div class="screen shop fit-screen collection"><div class="fit">
      <h2>Shop</h2>
      <div class="seg tabs">${[['cards', 'New cards'], ['upgrades', 'Card upgrades'], ['bunker', 'Bunker']].map(([k, n]) => `<button data-t="${k}" class="${tab === k ? 'on' : ''}">${n}</button>`).join('')}</div>
      <div class="shop-detail"></div><div class="shop-body"></div>
    </div></div>`);
    el.prepend(this.topBar(true));
    const body = el.querySelector('.shop-body');
    el.querySelectorAll('[data-t]').forEach(b => b.onclick = () => { this.app.audio.play('click'); this.showShop(b.dataset.t); });
    const detail = el.querySelector('.shop-detail');
    detail.hidden = tab === 'bunker';
    let selected;
    const shelf = (kind, note = '') => {
      const section = $(`<section class="shelf ${GROUP_CLS[kind]}"><div class="pool-label ${GROUP_CLS[kind]}">${GROUP_LABEL[kind]}<small>${note}</small></div><div class="shop-grid"></div></section>`);
      body.appendChild(section);
      return section.querySelector('.shop-grid');
    };
    const item = (id, priceTxt, can, label, extra, onBuy) => {
      const w = $(`<div class="shop-item"></div>`);
      w.appendChild(this.cardEl(id));
      const inspect = () => {
        if (selected === w) return;
        selected?.classList.remove('inspected');
        selected = w;
        w.classList.add('inspected');
        detail.innerHTML = tab === 'cards' ? extra : '<b>' + cardName(id) + '</b> · ' + extra;
      };
      w.onpointerenter = inspect;
      w.onfocusin = inspect;
      w.onclick = inspect;
      if (!selected || focusId === id) inspect();
      const b = $(`<button class="btn small ${can ? '' : 'grey'}" ${can ? '' : 'disabled'}>${label}<small>${priceTxt}</small></button>`);
      b.onclick = () => {
        if (!onBuy()) { this.app.audio.play('deny'); return; }
        this.app.audio.play('upgrade');
        const offsets = [...body.querySelectorAll('.shop-grid')].map(row => [row.parentElement.className, row.scrollLeft]);
        this.showShop(tab, id);
        for (const row of this.root.querySelectorAll('.shop-grid')) {
          row.scrollLeft = offsets.find(([key]) => key === row.parentElement.className)?.[1] || 0;
        }
      };
      w.appendChild(b);
      return w;
    };
    if (tab === 'cards') {
      const locked = ALL_CARDS.filter(c => !un.includes(c)).sort((a, b) => cardPrice(a) - cardPrice(b));
      if (!locked.length) body.appendChild($('<div class="empty-note">You own every card — upgrade them in Card upgrades.</div>'));
      for (const kind of GROUPS) {
        const ids = locked.filter(c => cardGroup(c) === kind);
        if (!ids.length) continue;
        const grid = shelf(kind);
        for (const id of ids) grid.appendChild(item(id, `🪙 ${cardPrice(id)}`, progress.coins >= cardPrice(id), 'Buy', cardInfo(id), () => buyCard(id)));
      }
    } else if (tab === 'upgrades') {
      for (const kind of GROUPS) {
        const ids = un.filter(c => cardGroup(c) === kind);
        const grid = shelf(kind, { attack: '+10% health', defence: '+8% damage', magic: '+15% power & duration' }[kind] + ' per level');
        for (const id of ids) {
          const lv = cardLevel(id), price = upgradePrice(id), max = lv >= MAX_CARD_LEVEL;
          const pips = `<div class="pips">${Array.from({ length: MAX_CARD_LEVEL }, (_, k) => `<i class="${k < lv ? 'on' : ''}"></i>`).join('')}</div>`;
          grid.appendChild(item(id, max ? '' : `🪙 ${price}`, !max && progress.coins >= price, max ? '★ Max' : `Lv ${lv + 1}`,
            `${pips}${cardBonusText(id) || 'Base strength'}`, () => upgradeCard(id)));
        }
      }
    } else {
      const lv = progress.bunkerLevel, gear = progress.bunkerGear;
      const current = bunkerStats(lv, gear);
      const box = $('<div class="bunker-workshop"></div>');
      const gun = s => s.turret ? s.turret.damage + ' damage' : 'Unarmed';
      const light = s => s.reveal ? s.reveal + ' tiles' : 'Off';
      const tracks = [
        ['base', '🏰', 'Bunker', lv, BUNKER_LEVELS.length, s => s.bunkerMax + ' HP',
          ['','Adds a ghost searchlight','Adds a roof rifle','Faster fire and wider coverage','Armor-piercing rounds','Armor-piercing rounds'][lv]],
        ['armor', '🛡️', 'Armor', gear.armor, BUNKER_GEAR.armor.length, s => s.bunkerMax + ' HP', 'Adds 10 health per rank'],
        ['rifle', '🎯', 'Rifle power', gear.rifle, BUNKER_GEAR.rifle.length, gun,
          current.turret ? current.turret.fireRate + ' shots/s · ' + current.turret.range + ' tiles' : 'Installs a rifle on the roof'],
        ['light', '🔦', 'Searchlight', gear.light, BUNKER_GEAR.light.length, light,
          current.piercesFog ? 'Reveals ghosts and cuts through fog' : 'Reveals ghosts. Rank 2 also cuts through fog.'],
      ];
      for (const [key, icon, title, rank, max, describe, note] of tracks) {
        const price = bunkerUpgradePrice(key);
        const next = price == null ? null : key === 'base' ? bunkerStats(lv + 1, gear)
          : bunkerStats(lv, {...gear, [key]: rank + 1});
        const canBuy = next && progress.coins >= price;
        const card = $(`<section class="bunker-track">
          <div class="track-icon">${icon}</div><h3>${title}</h3>
          <div class="pips">${Array.from({length:max}, (_, i) => `<i class="${i < rank ? 'on' : ''}"></i>`).join('')}</div>
          <div class="track-stat">${describe(current)}${next ? ' → <b>' + describe(next) + '</b>' : ''}</div>
          <div class="track-note">${note}</div>
          <button data-upgrade="${key}" class="btn ${canBuy ? '' : 'grey'}" ${canBuy ? '' : 'disabled'}>${next ? 'Upgrade · 🪙 ' + price : 'Max rank'}</button>
        </section>`);
        card.querySelector('button').onclick = () => {
          if (!upgradeBunker(key)) return;
          this.app.audio.play('upgrade');
          this.showShop('bunker');
        };
        box.appendChild(card);
      }
      body.appendChild(box);
    }
    this.root.appendChild(el);
    if (!selected) detail.hidden = true;
    if (tab === 'bunker') this.fitScreen(el);
    else {
      this.setupRows(el);
      if (focusId) selected?.scrollIntoView({block:'nearest', inline:'center'});
    }
    this.addCornerButtons();
  }

  // ================= PROFILE =================
  identityFields() {
    const p = progress;
    return `          <label class="identity">Username<input class="name-input" maxlength="16" value="${escapeHtml(p.name)}" spellcheck="false" title="Click to rename"></label>
          <label class="identity">Team name<input class="team-input" maxlength="20" value="${escapeHtml(p.team)}" placeholder="Team name" spellcheck="false"></label>
`;
  }

  bindIdentity(el) {
    const user = el.querySelector('.name-input'), team = el.querySelector('.team-input');
    for (const [input, key, fallback] of [[user,'name','Commander'],[team,'team','Iron Guard']]) {
      input.onfocus = () => input.select();
      input.oninput = () => { progress[key] = input.value.trim() || fallback; save(); };
      input.onblur = () => { input.value = progress[key]; };
      input.onkeydown = e => {
        if (e.key !== 'Enter' || e.isComposing) return;
        e.preventDefault();
        if (input === user) team.focus();
        else if (el.matches('form')) el.requestSubmit();
        else input.blur();
      };
    }
  }

  showTutorialIdentity() {
    this.clear();
    this.screen = 'identity';
    const form = $(`<form class="screen recruit" autocomplete="off">
      <div class="pause-box">
        <img class="recruit-avatar" src="${this.portraits[progress.avatar]}" alt="">
        <h2>Lead your team</h2>
        ${this.identityFields()}
        <div class="recruit-note">Change either name anytime in Profile.</div>
        <button class="btn" type="submit">Start practice ›</button>
      </div>
    </form>`);
    this.bindIdentity(form);
    form.onsubmit = e => {
      e.preventDefault();
      progress.identitySet = true; save();
      this.app.startMatch([], {tutorial:true});
    };
    this.root.append(form);
    this.addCornerButtons();
  }

  showProfile() {
    this.clear();
    this.screen = 'profile';
    const p = progress, losses = p.matches - p.wins - (p.draws || 0);
    const { into, need } = xpIntoLevel();
    const fmtStreak = s => s > 0 ? `${s} win${s > 1 ? 's' : ''}` : s < 0 ? `${-s} loss${s < -1 ? 'es' : ''}` : '—';
    const el = $(`<div class="screen profile fit-screen"><div class="fit">
      <div class="profile-head">
        <div class="avatar big"><img src="${this.portraits[p.avatar] || ''}"><div class="badge stroke">${p.level}</div></div>
        <div>
          ${this.identityFields()}
          <div class="sub">Rank ${p.level} · ${into} / ${need} XP to next rank</div>
        </div>
      </div>
      <div class="pool-label">Avatar</div>
      <div class="avatar-pick"></div>
      <div class="stats">
        <div><b>${p.matches}</b>Battles</div><div><b>${p.wins}</b>Wins</div><div><b>${losses}</b>Losses</div>
        <div><b>${p.matches ? Math.round(p.wins / p.matches * 100) : 0}%</b>Win rate</div>
        <div><b>${fmtStreak(p.streak)}</b>Current streak</div><div><b>${p.bestStreak}</b>Best win streak</div>
        <div><b>${p.totalDamage}</b>Bunker damage</div><div><b>${p.totalKills}</b>Undead destroyed</div>
        <div><b>${unlockedCards().length}/${ALL_CARDS.length}</b>Cards owned</div><div><b>${p.bunkerLevel}</b>Bunker level</div>
        <div><b>${new Set(p.log.map(m => m.arena).filter(Boolean)).size}/${ARENAS.length}</b>Arenas played</div><div><b>${p.coins}</b>Coins</div>
      </div>
      <div class="pool-label">Recent battles</div>
      <div class="log">${p.log.slice(0, 8).map(m => `<div class="${m.winner === 0 ? 'w' : m.winner === 1 ? 'l' : ''}"><b>${m.winner === 0 ? 'WIN' : m.winner === 1 ? 'LOSS' : 'DRAW'}</b> <span>${ARENAS.find(a => a.id === m.arena)?.name || 'Haunted Fields'}</span> <span>${fmtTime(m.t)}</span> <span>${m.date}</span></div>`).join('') || '<div>No battles yet.</div>'}</div>
    </div></div>`);
    el.prepend(this.topBar(true));
    this.bindIdentity(el);
    const pick = el.querySelector('.avatar-pick');
    for (const id of unlockedCards()) {
      const a = $(`<button class="avatar ${p.avatar === id ? 'on' : ''}" title="${cardName(id)}"><img src="${this.portraits[id] || ''}"></button>`);
      a.onclick = () => { p.avatar = id; save(); this.app.audio.play('click'); this.showProfile(); };
      pick.appendChild(a);
    }
    this.root.appendChild(el);
    this.fitScreen(el);
    this.addCornerButtons();
  }

  graphicsControls() {
    const group = $('<fieldset class="graphics"><legend>Graphics</legend></fieldset>');
    const modes = ['Performance', 'Balanced', 'High'];
    const descriptions = ['Lower resolution, no shadows', 'Standard resolution with shadows', 'Sharper detail, shadows and glow'];
    const note = $('<div class="graphics-note"></div>');
    const refresh = () => {
      const current = this.app.stage.quality;
      group.querySelectorAll('button').forEach((b, i) => b.setAttribute('aria-pressed', String(i === current)));
      note.textContent = current === 2 && !this.app.stage.hdr ? 'Sharper detail and shadows' : descriptions[current];
    };
    modes.forEach((name, i) => {
      const button = $(`<button type="button">${name}</button>`);
      button.onclick = () => {
        this.app.stage.setQuality(i);
        progress.graphics = i;
        save();
        refresh();
      };
      group.append(button);
    });
    group.append(note);
    refresh();
    return group;
  }

  addCornerButtons() {
    if (this.screen === 'title' || this.screen === 'home') {
      const settings = $('<button class="settings-open">⚙ Settings</button>');
      settings.onclick = () => {
        const modal = $('<dialog class="settings-dialog"><div class="pause-box"><h2>Settings</h2><button class="btn">Done</button></div></dialog>');
        const done = modal.querySelector('button');
        done.before(this.graphicsControls());
        done.onclick = () => modal.close();
        modal.onclose = () => modal.remove();
        this.root.append(modal);
        modal.showModal();
      };
      this.root.append(settings);
    }
    if (DEV_MENU_ENABLED) {
      const gear = $(`<button class="gear" title="Developer menu">⚙</button>`);
      gear.onclick = () => this.app.dev.toggle();
      this.root.append(gear);
    }
    const mute = $(`<button class="gear mute${DEV_MENU_ENABLED ? '' : ' solo'}" title="Sound">${progress.muted ? '🔇' : '🔊'}</button>`);
    mute.onclick = () => { progress.muted = !progress.muted; save(); this.app.audio.setMuted(progress.muted); mute.textContent = progress.muted ? '🔇' : '🔊'; };
    this.root.append(mute);
    // in battle: pause button (Esc / P also pause)
    if (this.game && this.screen === 'battle') {
      const pb = $(`<button class="pause-btn" title="Pause (Esc)">⏸</button>`);
      pb.onclick = () => this.app.setPaused(true);
      this.root.append(pb);
    }
  }


  // ================= HUD =================
  showHUD(game) {
    this.clear();
    this.game = game;
    this.screen = 'battle';
    this.armed = null; this.squad = null; this.hideAimTip();
    const rival = '<img class="rival" alt="" src="' + this.portraits.horseman + '"> Baron Hollow';
    const hud = $(`<div class="passthru" style="position:fixed;inset:0">
      <div class="hud-top">
        <div class="bunker-panel me"><div class="who stroke"><span><strong>YOU</strong> <bdi class="team-hud">${escapeHtml(progress.team)}</bdi></span><span class="n"></span></div><div class="hpbar"><b></b><i></i><span></span></div></div>
        <div class="timer-box"><div class="time stroke">0:00</div></div>
        <div class="bunker-panel enemy"><div class="who stroke"><span><strong>ENEMY</strong> ${rival}</span><span class="n"></span></div><div class="hpbar"><b></b><i></i><span></span></div></div>
      </div>
      <div class="side-labels" hidden><span>YOU · DEFEND LEFT</span><span>ATTACK RIGHT →</span></div>
      <div class="field-prompt" hidden></div>
      <div class="sab-status"></div>
      <div class="hud-bottom">
        <div class="energy"><div class="orb stroke">100</div><div class="lbl">Soul energy</div><div class="inc">+5 / 2s</div></div>
        <div class="cards">${FIELD_ORDER.filter(g => game.players[0].hand.some(id => cardGroup(id) === g)).map(g => `<div class="card-group ${GROUP_CLS[g]}"><div class="group-label">${g === 'attack' ? 'Attack →' : GROUP_LABEL[g]}</div><div class="group-cards"></div></div>`).join('')}</div>
      </div>
      <div class="vignette"></div>
    </div>`);
    this.root.appendChild(hud);
    this.hud = {
      prompt: hud.querySelector('.field-prompt'), sides: hud.querySelector('.side-labels'),
      me: hud.querySelector('.bunker-panel.me'), en: hud.querySelector('.bunker-panel.enemy'),
      time: hud.querySelector('.time'), timerBox: hud.querySelector('.timer-box'),
      orb: hud.querySelector('.orb'), inc: hud.querySelector('.inc'), cards: hud.querySelector('.cards'),
      vig: hud.querySelector('.vignette'), sab: hud.querySelector('.sab-status'),
    };
    if (game.guidedReplay || (game.guided && !progress.seenBattleSides)) {
      const sides = this.hud.sides;
      sides.classList.add('guided');
      sides.hidden = false;
      setTimeout(() => { sides.hidden = true; }, 3000);
      progress.seenBattleSides = true;
      save();
    }
    this.cardEls = {};
    for (const id of game.players[0].hand) {
      const c = this.cardEl(id);
      if (cardKind(id) === 'sabotage') {
        const tag = spellTarget(id);
        c.appendChild($(`<span class="spell-tag ${tag.side}">${tag.short}</span>`));
      }
      if (cardKind(id) === 'sabotage') c.appendChild($('<div class="cd" style="display:none"></div>'));
      c.addEventListener('pointerdown', e => this.cardDown(e, id, c));
      c.addEventListener('contextmenu', e => { e.preventDefault(); this.disarm(); });
      c.addEventListener('mouseenter', () => this.showCardTip(c, id));
      c.addEventListener('mouseleave', () => this.hideCardTip());
      this.hud.cards.querySelector(`.${GROUP_CLS[cardGroup(id)]} .group-cards`).appendChild(c);
      this.cardEls[id] = c;
    }
    this.addCornerButtons();
    this.lastEnergy = 0;
    this.lastPhase = 'opening';
    this.lastEsc = 0;
  }

  showCardTip(c, id) {
    if (this.drag || this.tut || this.squad || this.armed || this.coached?.contains(c)) return;
    this.hideCardTip();
    const r = c.getBoundingClientRect();
    const tip = $(`<div class="hint" style="left:${Math.max(184, Math.min(innerWidth - 184, r.left + r.width / 2))}px;top:${r.top - 10}px;font-size:18px;width:350px;max-width:350px;text-align:center;line-height:1.3">${battleTip(id, this.game)}</div>`);
    tip.style.pointerEvents = 'none';
    document.body.appendChild(tip); this.cardTip = tip;
  }
  hideCardTip() { if (this.cardTip) { this.cardTip.remove(); this.cardTip = null; } }

  updateHUD(game) {
    if (!this.hud) return;
    const now = performance.now();
    if (now - this.hud.lastUpdate < 50 && !game.over) return;
    this.hud.lastUpdate = now;
    const me = game.players[0], en = game.players[1];
    const set = (panel, p) => {
      const f = Math.max(0, p.bunkerHp / p.bunkerMax) * 100;
      panel.querySelector('i').style.width = f + '%';
      panel.querySelector('b').style.width = f + '%';
      panel.querySelector('.hpbar span').textContent = `${p.bunkerHp} / ${p.bunkerMax}`;
    };
    set(this.hud.me, me); set(this.hud.en, en);
    const frenzy = game.frenzy() > 0;
    this.hud.timerBox.classList.toggle('final', frenzy);
    this.hud.time.textContent = game.tutorial ? 'Practice' : game.awaitingPlay ? 'Ready' : frenzy ? fmtTime(Math.ceil(CONFIG.global.timeLimit - game.t)) : fmtTime(game.t);
    const label = this.hud.cards.querySelector('.def .group-label');
    const capacity = '← Defense ' + game.occupied[0].size + '/' + CONFIG.global.buildSpotsPerSide;
    if (label && label.textContent !== capacity) label.textContent = capacity;
    const e = Math.floor(me.energy);
    if (e !== this.lastEnergy) { this.hud.orb.textContent = e; if (e > this.lastEnergy) { this.hud.orb.classList.remove('bump'); void this.hud.orb.offsetWidth; this.hud.orb.classList.add('bump'); } this.lastEnergy = e; }
    this.hud.inc.textContent = me.energy >= CONFIG.global.maxEnergy ? 'FULL' : `+${game.incomePerTick(0).toFixed(1)} / ${CONFIG.global.incomeInterval}s`;
    for (const [id, c] of Object.entries(this.cardEls)) {
      const cost = game.cardCost(0, id);
      c.querySelector('.cost span').textContent = cost;
      c.classList.toggle('poor', me.energy < cost);
      if (cardKind(id) === 'sabotage') {
        const cd = game.cooldownLeft(0, id), el = c.querySelector('.cd');
        if (cd > 0) { el.style.display = 'grid'; el.style.setProperty('--p', (cd / CONFIG.sabotage[id].cooldown * 100) + '%'); el.textContent = Math.ceil(cd); }
        else el.style.display = 'none';
      }
    }
    // status chips
    const chips = [];
    for (let l = 0; l < 3; l++) { if (game.fogUntil[1][l] > game.t) chips.push(`🌫 Enemy ${LANE_NAMES[l]} lane fogged`); if (game.fogUntil[0][l] > game.t) chips.push(`<span style="color:#ff8a8a">🌫 Your ${LANE_NAMES[l]} lane fogged!</span>`); }
    if (game.empUntil[1] > game.t) chips.push('⚡ Enemy machines down');
    if (game.empUntil[0] > game.t) chips.push('<span style="color:#ff8a8a">⚡ EMP: your machines are down!</span>');
    if (me.raiseCharges > 0) chips.push(`💀 Raise Dead ×${me.raiseCharges}`);
    if (game.warcryUntil[0] > game.t) chips.push(`📯 War Cry ${Math.ceil(game.warcryUntil[0] - game.t)}s`);
    if (me.shieldHp > 0 && me.shieldUntil > game.t) chips.push(`🛡 Shield ${Math.ceil(me.shieldHp)}`);
    for (let l = 0; l < 3; l++) if (game.freezeUntil[0][l] > game.t) chips.push(`❄ ${LANE_NAMES[l]} lane frozen`);
    if (game.warcryUntil[1] > game.t) chips.push('<span style="color:#ff8a8a">📯 Enemy War Cry!</span>');
    const html = chips.map(c => `<div>${c}</div>`).join('');
    if (html !== this.lastChips) { this.hud.sab.innerHTML = html; this.lastChips = html; }
    if (this.panel) this.refreshPanel();
    if (game.over || this.guideId) this.hud.sides.hidden = true;
    this.updateHints(game);
    if (this.tut) this.updateTutorial();
  }

  // ================= PAUSE =================
  showPause(on) {
    this.pauseEl?.remove(); this.pauseEl = null;
    if (!on) return;
    const el = $(`<div class="pause-screen"><div class="pause-box">
      <h2>Paused</h2>
      <button class="btn big" data-a="resume">▶ Resume</button>
      <button class="btn red" data-a="quit">Quit battle</button>
      <div class="pause-note">${this.game?.tutorial || this.game?.guidedReplay ? 'Quitting ends practice.' : 'Quitting counts as a loss (no coins).'}</div>
    </div></div>`);
    el.querySelector('[data-a=resume]').before(this.graphicsControls());
    el.querySelector('[data-a=resume]').onclick = () => this.app.setPaused(false);
    el.querySelector('[data-a=quit]').onclick = () => this.app.quitBattle();
    this.root.appendChild(el);
    this.pauseEl = el;
  }
  flashDamage() { const v = this.hud && this.hud.vig; if (!v) return; v.classList.add('on'); clearTimeout(this.vt); this.vt = setTimeout(() => v.classList.remove('on'), 120); }
  banner(text, small = '', cls = '') {
    const b = $(`<div class="banner ${cls}">${text}${small ? `<small>${small}</small>` : ''}</div>`);
    this.root.appendChild(b); setTimeout(() => b.remove(), 2700);
  }
  toast(text) { const t = $(`<div class="toast">${text}</div>`); this.root.appendChild(t); setTimeout(() => t.remove(), 1700); }

  // ================= CARD INPUT =================
  // • Drag a card onto the field to play it once.
  // • SQUAD: tap undead cards to select them — any mix, each as often as you like (3× bats, 1× pumpkin,
  //   2× zombie…). Then drag any of them (or click a gate) and the whole squad spawns in that lane.
  //   Right-click a card to take one off it; Esc clears the squad.
  // • Tap a defender or magic card to select it, then click a build spot / lane to play it (it deselects after).
  cardDown(e, id, el) {
    if (this.tut?.pending) return;
    if (this.tut && this.tutSteps[this.tut.step].wait === 'group' && e.button === 0) {
      if (!this.squadSize() && id !== 'skeleton') return;
      if (this.squadSize() && !this.squad.includes('zombie') && id !== 'zombie') return;
    }
    if (this.tut && !this.tutSteps[this.tut.step].cards?.includes(id)) return;
    if (e.button === 2) { e.preventDefault(); this.untapCard(id); return; }
    if (e.button !== 0 || !this.game || this.game.over) return;
    e.preventDefault();
    this.app.audio.init();
    const sx = e.clientX, sy = e.clientY;
    let dragging = false;
    const move = ev => {
      if (!dragging && Math.hypot(ev.clientX - sx, ev.clientY - sy) > 7) { dragging = true; this.startDrag(ev, id, el); }
      if (dragging) this.moveDrag(ev);
    };
    const up = ev => {
      window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up);
      if (dragging) this.endDrag(ev); else this.tapCard(id);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  }
  squadSize() { return this.squad ? this.squad.length : 0; }
  squadCost() { return (this.squad || []).reduce((a, t) => a + this.game.cardCost(0, t), 0); }
  tapCard(id) {
    this.closePanel();
    if (cardKind(id) === 'undead') {
      if (this.squadCost() + this.game.cardCost(0,id) > this.game.players[0].energy) {
        this.app.audio.play('deny'); this.toast('Not enough soul to add another attacker'); return;
      }
      this.armed = null;
      this.squad ??= [];
      if (this.squad.length >= 20) { this.app.audio.play('deny'); this.toast('A squad can hold up to 20 undead'); return; }
      this.squad.push(id);
      this.app.audio.play('click');
      this.onPlayerAction('squad');
    } else {
      this.squad = null;
      if (this.armed && this.armed.id === id) this.armed = null; else this.armed = { id, n: 1 };
      this.app.audio.play('click');
      this.onPlayerAction('arm');
    }
    this.app.view.clearPreview(); this.hideAimTip();
    this.refreshArmed();
  }
  untapCard(id) {
    if (this.tut && this.tutSteps[this.tut.step].wait === 'group') return this.disarm();
    if (this.squad && this.squad.includes(id)) {
      this.squad.splice(this.squad.lastIndexOf(id), 1);
      if (!this.squad.length) this.squad = null;
      this.app.audio.play('click');
    } else if (this.armed && this.armed.id === id) this.armed = null;
    else return this.disarm();
    this.refreshArmed();
  }
  disarm() {
    if (!this.armed && !this.squad) return;
    this.armed = null; this.squad = null; this.refreshArmed();
    this.app.view.clearPreview(); this.hideAimTip();
  }
  guideSelection(id) {
    if (this.guideId === id) return;
    this.guideId = id;
    this.app.view.guideCard(id, this.game, this.tut?.spot);
    if (id) this.coachGroup(null);
    this.hideCardTip();
    const prompt = this.hud.prompt;
    prompt.hidden = !id || !!this.tut;
    if (!id) return;
    const kind = cardKind(id);
    prompt.textContent = kind === 'undead' ? 'Attack → Choose a gate on the right'
      : kind === 'defender' ? '← Defend on a lit tile beside the path'
      : spellEffect(id, this.game) + ' · ' + spellTarget(id).label;
    prompt.classList.toggle('guided', this.game.guided);
  }
  refreshArmed() {
    this.guideSelection(this.armed?.id || this.squad?.[0] || null);
    const counts = {};
    for (const t of this.squad || []) counts[t] = (counts[t] || 0) + 1;
    for (const [cid, c] of Object.entries(this.cardEls || {})) {
      const on = (this.armed && this.armed.id === cid) || counts[cid] > 0;
      c.classList.toggle('armed', !!on);
      let b = c.querySelector('.stack');
      if (counts[cid]) {
        if (!b) { b = $('<div class="stack stroke"></div>'); c.appendChild(b); }
        b.textContent = '×' + counts[cid];
      } else if (b) b.remove();
    }
    // squad summary above the card bar
    if (!this.hud) return;
    let bar = this.hud.squadBar;
    if (!this.squad) { if (bar) bar.style.display = 'none'; return; }
    if (!bar) { bar = this.hud.squadBar = $('<div class="squad-bar"></div>'); this.root.querySelector('.hud-bottom').appendChild(bar); }
    const order = [...new Set(this.squad)];
    const ground = this.squad.map(id => CONFIG.undead[id]).filter(c => !c.invisible && !c.flying);
    const canPush = ground.some(c => c.speed > ground[0].speed);
    bar.innerHTML = `<b>Squad</b> ${order.map(t => `<span class="sq"><img src="${this.portraits[t] || ''}">${counts[t]}× ${cardName(t)}</span>`).join('')}
      <span class="sq-cost">${this.squadCost()} soul</span><span class="sq-hint">${canPush ? 'Faster allies push from behind' : 'Right-click to remove · Esc to clear'}</span>`;
    bar.style.display = '';
  }
  // what would happen if `id` were played at ground point p (shared by drag, armed hover and armed click)
  evalTarget(id, p, n = 1) {
    const g = this.game, view = this.app.view, kind = cardKind(id);
    view.clearPreview();
    const unit = g.cardCost(0, id), cost = kind === 'undead' ? unit * n : unit;
    const afford = g.players[0].energy >= (kind === 'undead' ? unit : cost);
    if (!p) return { tip: '', good: false };
    if (kind === 'undead') {
      if (this.tut && this.tutSteps[this.tut.step].wait === 'group' &&
          !(this.squad?.[0] === 'skeleton' && this.squad.includes('zombie'))) {
        return {tip: 'Select the Skeleton and Zombie Runner first', good:false};
      }
      let best = -1, bd = 3.2;
      GATES[1].forEach((gp, l) => { const dd = Math.hypot(p.x - gp.x, p.y - gp.y); if (dd < bd) { bd = dd; best = l; } });
      if (best < 0 && p.x > W - HALF - 1) { let bl = 99; for (let l = 0; l < 3; l++) { const dd = distToLane(LANES[1][l], p.x, p.y); if (dd < bl && dd < 2.25) { bl = dd; best = l; } } }
      if (best < 0) return { tip: 'Drop on a gate →', good: false };
      view.highlightGate(best); view.highlightLane(best, 1);
      if (this.squad) {
        const total = this.squadCost(), have = g.players[0].energy;
        return { target: { lane: best }, good: have >= g.cardCost(0, this.squad[0]), tip: `${this.squad.length} → ${LANE_NAMES[best]} lane${have < total ? ` · ${Math.ceil(total - have)} soul short` : ''}` };
      }
      return { target: { lane: best }, good: afford, tip: !afford ? `Need ${unit} soul` : `Send to ${LANE_NAMES[best]} lane (${laneLen(best)})` };
    }
    if (kind === 'defender') {
      if (this.tut) {
        const spot = this.tut.spot;
        if (Math.hypot(p.x - spot.x, p.y - spot.y) > 1.2) return { tip:'Click the circled tile', good:false };
        p = spot;
      }
      if (p.x >= HALF) return { tip: 'Place defenders on your side ←', good: false };
      let i = Math.floor(p.x), j = Math.floor(p.y);
      let st = g.canPlace(0, id, i, j);
      if (st === 'invalid' || st === 'occupied') {
        let best = 1.55;
        for (const tile of BUILD_TILES[0]) {
          const distance = Math.hypot(tile.x - p.x, tile.y - p.y);
          if (distance >= best || g.canPlace(0, id, tile.i, tile.j) !== 'ok') continue;
          best = distance;
          i = tile.i; j = tile.j; st = 'ok';
        }
      }
      const ok = st === 'ok' && afford;
      view.showPreview(id, i, j, ok, CONFIG.defenders[id].levels[0].range, g);
      return { target: { i, j, ok }, good: ok, hideGhost: true,
        tip: st === 'invalid' ? 'Place beside a path' : st === 'occupied' ? 'Spot taken' : st === 'full' ? `All ${CONFIG.global.buildSpotsPerSide} build spots used` : st === 'max' ? 'Only one allowed' : !afford ? `Need ${cost} soul` : id === 'samurai' ? `Guard ${LANE_NAMES[nearestLane(0,i+0.5,j+0.5)]} lane` : `Place ${CONFIG.defenders[id].name}` };
    }
    // magic
    const c = CONFIG.sabotage[id], cd = g.cooldownLeft(0, id);
    let target = null, where = '';
    if (c.target === 'enemyLane' || c.target === 'myLane') {
      const side = c.target === 'enemyLane' ? 1 : 0;
      let best = -1, bl = 2.2;
      for (let l = 0; l < 3; l++) { const dd = distToLane(LANES[side][l], p.x, p.y); if (dd < bl) { bl = dd; best = l; } }
      if (this.tut && id === 'fog' && best !== 1) return {tip:'Use the marked middle lane on the right',good:false};
      if (best >= 0) { view.highlightLane(best, side); target = { lane: best }; }
      where = side ? 'Drop on an enemy lane →' : 'Drop on one of your lanes ←';
    } else if (c.target === 'enemyHalf') {
      if (p.x > W - HALF - 1) { view.highlightHalf(true); target = { lane: 0 }; }
      where = 'Play on the enemy side →';
    } else target = { lane: 0 };
    const good = !!target && afford && cd <= 0;
    return { target, good, tip: !target ? where : cd > 0 ? `Cooldown ${Math.ceil(cd)}s` : !afford ? `Need ${cost} soul` : c.name };
  }
  // play `id` at target; returns true if anything happened
  playAt(id, target, n = 1) {
    const g = this.game, kind = cardKind(id);
    if (!target || g.over) return false;
    let ok = false;
    if (kind === 'undead') {
      const list = this.squad && this.squad.length ? this.squad.slice() : [id];
      let sent = 0, gap = 0;
      for (const t of list) {
        if (!g.sendUndead(0, t, target.lane, false, gap)) continue;
        sent++; gap += (CONFIG.undead[t].swarmCount ? 1.4 : 0.55) * (CONFIG.undead[t].size || 1);
      }
      ok = sent > 0;
      if (ok && list.length > 1) { this.onPlayerAction('group'); if (sent < list.length) this.toast(`Sent ${sent} of ${list.length} — not enough soul for the rest`); }
      if (ok) { this.squad = null; this.refreshArmed(); this.hideAimTip(); }
    } else if (kind === 'defender') ok = target.ok && !!g.placeDefender(0, id, target.i, target.j);
    else ok = g.playSabotage(0, id, target.lane);
    if (!ok) { this.app.audio.play('deny'); const cost = g.cardCost(0, id); if (g.players[0].energy < cost) this.toast(`Not enough soul energy (${cost})`); }
    else {
      g.awaitingPlay = false;
      this.onPlayerAction(kind === 'sabotage' ? 'magic' : kind);
      if (kind === 'sabotage') this.onPlayerAction(id);
    }
    return ok;
  }

  startDrag(e, id, el) {
    this.hideCardTip();
    this.closePanel();
    this.hideAimTip();
    const n = 1;
    if (cardKind(id) === 'undead' && this.squad && !this.squad.includes(id)) { this.squad.push(id); this.refreshArmed(); }
    if (cardKind(id) !== 'undead' && this.squad) this.disarm();
    const ghost = el.cloneNode(true); ghost.classList.add('drag-ghost'); ghost.classList.remove('poor', 'armed');
    document.body.appendChild(ghost);
    const tip = $(`<div class="drag-tip"></div>`); document.body.appendChild(tip);
    el.classList.add('dragging');
    this.guideSelection(id);
    this.drag = { id, kind: cardKind(id), el, ghost, tip, target: null, n };
  }
  tipX(x) { return Math.max(180, Math.min(innerWidth - 180, x)) + 'px'; }
  moveDrag(e) {
    const d = this.drag; if (!d) return;
    d.ghost.style.left = e.clientX + 'px'; d.ghost.style.top = e.clientY + 'px';
    d.tip.style.left = this.tipX(e.clientX); d.tip.style.top = e.clientY + 'px';
    const overBar = this.hud.cards.closest('.hud-bottom').contains(document.elementFromPoint(e.clientX, e.clientY));
    const r = overBar ? { tip: '', good: false } : this.evalTarget(d.id, this.app.view.pickGround(e.clientX, e.clientY), d.n);
    if (overBar) this.app.view.clearPreview();
    d.target = r.target || null;
    d.ghost.classList.toggle('hidden', !!r.hideGhost);
    d.tip.textContent = r.tip; d.tip.className = 'drag-tip ' + (r.good ? 'good' : 'bad');
    d.tip.style.display = r.tip ? 'block' : 'none';
  }
  endDrag(e) {
    const d = this.drag; if (!d) return;
    this.moveDrag(e);
    this.drag = null;
    d.ghost.remove(); d.tip.remove(); d.el.classList.remove('dragging');
    this.app.view.clearPreview();
    if (d.target && this.playAt(d.id, d.target, d.n)) this.disarm();
    this.guideSelection(this.armed?.id || this.squad?.[0] || null);
  }
  // armed card follows the mouse over the battlefield
  aimMove(e) {
    if ((!this.armed && !this.squad) || this.drag || !this.game || this.game.over) { this.hideAimTip(); return; }
    const overBar = this.hud.cards.closest('.hud-bottom').contains(document.elementFromPoint(e.clientX, e.clientY));
    if (overBar) { this.app.view.clearPreview(); this.hideAimTip(); return; }
    const aid = this.squad ? this.squad[0] : this.armed.id;
    const r = this.evalTarget(aid, this.app.view.pickGround(e.clientX, e.clientY), 1);
    if (!this.aimTip) { this.aimTip = $('<div class="drag-tip"></div>'); document.body.appendChild(this.aimTip); }
    const t = this.aimTip;
    t.style.left = this.tipX(e.clientX); t.style.top = e.clientY + 'px';
    t.textContent = r.tip; t.className = 'drag-tip ' + (r.good ? 'good' : 'bad'); t.style.display = r.tip ? 'block' : 'none';
  }
  hideAimTip() { if (this.aimTip) { this.aimTip.remove(); this.aimTip = null; } }

  // ================= DEFENDER PANEL =================
  canvasClick(e) {
    if (!this.game || this.drag) return;
    if (this.tut && !this.squad && !this.armed) {
      const rifleman = this.tut.rifleman;
      if (rifleman && !this.tut.pending && this.tutSteps[this.tut.step].wait === 'upgrade') {
        const base = this.app.view.worldToScreen(rifleman.x, rifleman.y);
        const head = this.app.view.worldToScreen(rifleman.x, rifleman.y, 1.6);
        if (Math.abs(e.clientX - base.x) < 42 && e.clientY >= head.y - 22 && e.clientY <= base.y + 32) this.openPanel(rifleman);
      }
      return;
    }
    const p = this.app.view.pickGround(e.clientX, e.clientY);
    if (!p) return this.closePanel();
    if (this.app.dev?.placeMode) { this.app.dev.placeAt(p); return; }
    if (this.squad || this.armed) {   // squad → send it here; armed defender/magic → play and stay armed
      const aid = this.squad ? this.squad[0] : this.armed.id;
      const r = this.evalTarget(aid, p, 1);
      if (r.target) { if (this.playAt(aid, r.target, 1)) this.disarm(); }   // played → deselect right away
      else { this.app.audio.play('deny'); }
      return;
    }
    const i = Math.floor(p.x), j = Math.floor(p.y);
    const def = this.game.occupied[0].get(i * 100 + j) || this.game.occupied[1].get(i * 100 + j);
    if (def && def.side === 0) this.openPanel(def);
    else if (def) this.toast(`Enemy ${CONFIG.defenders[def.type].name} · level ${def.level + 1}`);
    else this.closePanel();
  }
  openPanel(def) {
    this.closePanel();
    this.app.audio.play('click');
    const el = $(`<div class="dpanel"></div>`);
    this.root.appendChild(el);
    this.panel = { el, def };
    this.app.view.select(def);
    this.refreshPanel(true);
    this.onPlayerAction('panel');
  }
  closePanel() { if (this.panel) { this.panel.el.remove(); this.panel = null; this.app.view.select(null); } }
  refreshPanel(force) {
    const { el, def } = this.panel;
    const g = this.game;
    if (!g.defenders.includes(def)) return this.closePanel();
    const c = CONFIG.defenders[def.type], s = defStats(def);
    const upCost = g.upgradeCost(def);
    const energy = Math.floor(g.players[0].energy);
    const key = [def.level, def.target, energy >= (upCost ?? 1e9), g.players[0].airstrikeUsed, energy].join('|');
    if (!force && key === this.panel.key) return;
    this.panel.key = key;
    const next = def.level < 2 ? c.levels[def.level + 1] : null;
    const stats = def.type === 'commander' ? `Defenders in its circle: +${Math.round(s.auraDamage * 100)}% damage, +${Math.round(s.auraBoost * 100)}% fire rate · radius ${s.range}` : `Dmg ${s.damage} · Range ${s.range} · ${s.fireRate}/s${s.heavy ? ' · Heavy' : ''}${s.detect ? ' · Sees ghosts' : ''}`;
    el.innerHTML = `<button class="x">×</button>
      <h3 class="stroke"><span>${c.name}</span><span class="stars">${'★'.repeat(def.level + 1)}${'☆'.repeat(2 - def.level)}</span></h3>
      <div class="stats">${stats}</div>
      ${next ? `<div class="row"><button class="btn small up" data-a="up" ${energy < upCost ? 'disabled' : ''}>⬆ Level ${def.level + 2} · ${upCost}<small>${next.desc}</small></button></div>` : '<div class="stats" style="color:#ffcf4a">★ Max level</div>'}
      ${def.type !== 'commander' ? `<div class="lbl">Target</div><div class="row tg">${TARGET_MODES.map(m => `<button data-t="${m}" class="${def.target === m ? 'on' : ''}">${m[0].toUpperCase() + m.slice(1)}</button>`).join('')}</div>` : ''}
      ${s.airstrike ? `<div class="lbl">Airstrike (once per match)</div><div class="row tg">${g.players[0].airstrikeUsed ? '<span class="stats">Used</span>' : LANE_NAMES.map((n, l) => `<button data-s="${l}">✈ ${n}</button>`).join('')}</div>` : ''}
      <div class="row"><button class="btn small red" data-a="sell" style="flex:1">Sell · +${g.sellValue(def)}</button></div>`;
    el.querySelector('.x').onclick = () => this.closePanel();
    const up = el.querySelector('[data-a=up]'); if (up) up.onclick = () => { if (!g.upgrade(def)) this.app.audio.play('deny'); else this.onPlayerAction('upgrade'); this.refreshPanel(true); };
    if (this.tut) {
      el.classList.add('practice-upgrade');
      el.querySelectorAll('.tg, .lbl, [data-a=sell], .x').forEach(node => node.remove());
      if (up) up.classList.add('practice-focus');
    }
    const sell = el.querySelector('[data-a=sell]');
    if (sell) sell.onclick = () => { g.sell(def); this.closePanel(); };
    el.querySelectorAll('[data-t]').forEach(b => b.onclick = () => { g.setTargetMode(def, b.dataset.t); this.app.audio.play('click'); this.refreshPanel(true); });
    el.querySelectorAll('[data-s]').forEach(b => b.onclick = () => { g.airstrike(def, +b.dataset.s); this.refreshPanel(true); });
    // position near the defender
    if (this.tut) {
      el.style.left = 'auto';
      el.style.right = '5%';
      el.style.top = Math.max(this.tut.el.getBoundingClientRect().bottom + 10, (innerHeight - el.offsetHeight) / 2) + 'px';
      return;
    }
    const sp = this.app.view.worldToScreen(def.x, def.y, 1);
    const x = Math.min(window.innerWidth - el.offsetWidth - 12, Math.max(10, sp.x + 40)), y = Math.min(window.innerHeight - el.offsetHeight - this.hud.cards.closest('.hud-bottom').offsetHeight - 24, Math.max(90, sp.y - 120));
    el.style.left = x + 'px'; el.style.top = y + 'px';
  }

  // ================= GUIDED PRACTICE =================
  startTutorial(game) {
    const gate = GATES[1][1];
    const spot = BUILD_TILES[0].find(t => t.i === 11 && t.j === 9);
    // Practice has no CPU or scheduled waves. Show one small, mirrored swarm on cue.
    const swarm = () => {
      for (const side of [0, 1]) {
        for (let i = 0; i < 3; i++) game.spawnUnit('skeleton', side, 1, -i * 0.85, null, null, true);
      }
    };
    const fogSpot = lanePoint(LANES[1][1], 5);
    const guard = BUILD_TILES[1].slice().sort((a,b) =>
      Math.hypot(a.x-fogSpot.x,a.y-fogSpot.y) - Math.hypot(b.x-fogSpot.x,b.y-fogSpot.y))[0];
    this.tutSteps = [
      { title: 'Hold the line', text: '<span class="practice-sides">You’re the <b class="ally-goal">BLUE bunker on the left</b>.<br>Your enemy is the <b class="enemy-goal">RED bunker on the right</b>.</span>Defend your bunker and destroy the enemy bunker before yours falls.' },
      { title: 'Defend left', text: 'Click the <b>Rifleman</b> card, then click the circled green tile on the left.<br>He fires automatically.',
        cards: ['rifleman'], wait: 'upgrade', target: () => spot },
      { title: 'Automatic swarms', swarm: true, text: '<b>Both sides</b> face automatic swarms, even when nobody attacks.<br>Watch your Rifleman stop the Skeletons in the middle lane.', onShow: swarm },
      { title: 'Attack right', text: 'Click the <b>Skeleton</b> card, then click the glowing gate on the right.<br>Each of the three lanes leads your attackers to hit the red bunker.',
        cards: ['skeleton'], wait: 'undead', target: () => gate },
      { title: 'Squad push', text: 'Click the <b>Skeleton</b> to start a squad.<br>Each click adds a troop. You can only add what your <b>soul</b> can pay for.',
        cards: ['skeleton', 'zombie'], wait: 'group', target: () => this.squadSize() >= 2 && gate },
      { title: 'Magic · Fog of War', text: 'Click <b>Fog of War</b>, then click the circled enemy path.<br>The red Rifleman won’t see your troops in the fog.',
        cards: ['fog'], wait: 'magic', target: () => fogSpot,
        onShow: () => game.placeDefender(1, 'rifleman', guard.i, guard.j, true) },
      { title: 'Soul energy', text: `Cards cost <b>soul</b>. It refills every ${CONFIG.global.incomeInterval} seconds.<br>Send attackers to earn more. Income speeds up after ${fmtTime(CONFIG.global.incomeRampStart)}.`, focusSoul: true, last: true },
    ];
    this.tut = { step: -1, spot };
    this.actions = new Set();
    const el = $(`<div class="tut-panel"><div class="tut-step"></div><div class="tut-text" aria-live="polite"></div>
      <div class="tut-btns"><button class="btn small grey" data-a="skip">Skip</button><button class="btn small" data-a="next">Next ›</button></div></div>`);
    el.querySelector('[data-a=skip]').onclick = () => this.endTutorial();
    el.querySelector('[data-a=next]').onclick = () => { this.app.audio.play('click'); this.tutAdvance(); };
    this.root.appendChild(el);
    this.tut.el = el;
    this.tutAdvance();
  }
  tutAdvance() {
    const t = this.tut; if (!t) return;
    const prev = this.tutSteps[t.step];
    if (prev?.last) return this.endTutorial();
    t.step++;
    t.pending = false;
    const st = this.tutSteps[t.step];
    t.el.querySelector('.tut-step').textContent = `${t.step + 1} / ${this.tutSteps.length} · ${st.title}`;
    t.el.querySelector('.tut-text').innerHTML = st.text;
    const next = t.el.querySelector('[data-a=next]');
    next.style.display = st.wait || st.swarm ? 'none' : '';
    next.textContent = st.last ? 'Finish' : 'Next ›';
    this.closePanel();
    this.hideCardTip();
    for (const [id, card] of Object.entries(this.cardEls)) {
      card.classList.toggle('practice-focus', !!st.cards?.includes(id));
      card.classList.toggle('practice-idle', !st.cards?.includes(id));
    }
    this.hud.orb.classList.toggle('practice-focus', !!st.focusSoul);
    this.game.players[0].energy = Math.min(CONFIG.global.maxEnergy, Math.max(300, this.game.players[0].energy));
    this.actions.clear();
    if (st.onShow) st.onShow();
    this.disarm();
    this.updateTutorial();
  }
  updateTutorial() {
    const t = this.tut;
    const st = this.tutSteps[t.step];
    if (st.wait === 'upgrade' && this.actions.has('defender') && !t.rifleman) {
      t.rifleman = this.game.defenders.find(d => d.side === 0);
      st.cards = [];
      this.cardEls.rifleman.classList.remove('practice-focus');
      this.cardEls.rifleman.classList.add('practice-idle');
      t.el.querySelector('.tut-text').innerHTML = 'Click the <b>Rifleman on the field</b>, then click <b>Level 2</b>.<br>Upgrading costs soul and makes him shoot faster.';
    }
    if (st.swarm && !t.cleared && this.game.players[0].kills >= 3) {
      t.cleared = true;
      t.el.querySelector('.tut-text').innerHTML = '<b>All three stopped!</b> Your Rifleman protected the middle lane.<br>In battle, guard all three paths.';
      t.el.querySelector('[data-a=next]').style.display = '';
    }
    if (st.wait && this.actions.has(st.wait) && !t.pending) {
      t.pending = true;
      if (st.wait === 'upgrade') this.closePanel();
      if (st.wait === 'magic') {
        t.el.querySelector('.tut-text').innerHTML = 'Your troops can slip past!<br>Spells recharge after use.';
        for (let i=0; i<3; i++) this.game.spawnUnit('zombie', 1, 1, 2 - i * 0.75);
      }
      setTimeout(() => {
        if (this.tut !== t) return;
        t.pending = false;
        this.tutAdvance();
      }, st.wait === 'magic' ? 2600 : 450);
    }
    if (st.wait === 'group' && !t.pending && t.count !== this.squadSize()) {
      this.cardEls.skeleton.classList.toggle('practice-focus', !this.squadSize());
      this.cardEls.zombie.classList.toggle('practice-focus', this.squadSize() === 1);
      t.count = this.squadSize();
      t.el.querySelector('.tut-text').innerHTML = t.count >= 2
        ? '<b>Click the glowing gate</b> to send both together.<br>Faster troops push slower allies ahead.'
        : t.count ? 'Now click the <b>Zombie Runner</b> to add it.<br>Watch the squad’s total soul cost above your cards.' : st.text;
    }
    if (!t.pts) {
      const ring = $('<div class="practice-ring"></div>');
      this.root.appendChild(ring);
      t.pts = [ring];
    }
    const point = st.target?.();
    const ring = t.pts[0];
    ring.hidden = !point || !!t.pending || !!this.panel;
    if (!ring.hidden) {
      const pos = this.app.view.worldToScreen(point.x, point.y);
      ring.style.left = pos.x + 'px';
      ring.style.top = pos.y + 'px';
    }
  }
  endTutorial() {
    const t = this.tut; if (!t) return;
    t.el.remove(); (t.pts || []).forEach(e => e.remove());
    this.tut = null;
    progress.tutorialDone = true; save();
    this.app.toMenu();
    const replay = progress.firstMatchDone || progress.matches > 0;
    this.clear();
    this.screen = 'first-battle';
    const intro = $(`<div class="screen first-battle"><div class="pause-box">
      <h2>${replay ? 'Ready for a guided battle?' : 'Ready for your first battle?'}</h2>
      <p>${replay ? 'Practice with the starter deck. No rewards or changes to your record.' : 'Show them what you’ve got!'}</p>
      <button class="btn" data-a="begin">Start battle</button>
      ${replay ? '<button class="btn grey small" data-a="home">Home</button>' : ''}
    </div></div>`);
    intro.querySelector('[data-a=begin]').onclick = () => this.app.startMatch(progress.hand, {guidedReplay:replay});
    if (replay) intro.querySelector('[data-a=home]').onclick = () => this.showHome();
    this.root.appendChild(intro);
  }

  afterFirstBattle() {
    const owned = unlockedCards();
    const options = [...new Set(['flamethrower','ghost','freeze',...ALL_CARDS])]
      .filter(id => !owned.includes(id) && cardPrice(id) <= progress.coins).slice(0,3);
    this.app.toMenu();
    if (options.length) this.showStarterShop(options);
  }

  showStarterShop(options) {
    this.clear();
    this.screen = 'starter-shop';
    const el = $(`<div class="screen starter-shop">
      <h2>Pick one card or save your coins</h2>
      <p>Battles earn coins for cards and bunker upgrades. You have <b>🪙 ${progress.coins}</b>.</p>
      <div class="picks"></div>
      <button class="btn grey small" data-a="save">Save coins &amp; go home</button>
      <p>Choose any 12 cards in Deck. The full Shop is on Home.</p>
    </div>`);
    const hand = fillHand(progress.hand);
    for (const id of options) {
      const out = hand.find(c => cardGroup(id) === cardGroup(c) && !STARTER_UNLOCKS.includes(c))
        || hand.slice().reverse().find(c => cardGroup(c) === cardGroup(id) && c !== 'fog')
        || hand[hand.length-1];
      const item = $(`<div class="pick"><div>${battleTip(id,this.game)}</div>
        <small>Replaces ${cardName(out)}</small>
        <button class="btn small">Buy &amp; equip · 🪙 ${cardPrice(id)}</button></div>`);
      item.prepend(this.cardEl(id));
      item.querySelector('button').onclick = () => {
        if (!buyCard(id)) return;
        progress.hand = validHand(hand.map(c => c === out ? id : c));
        save();
        this.app.audio.play('upgrade');
        this.showHome();
      };
      el.querySelector('.picks').appendChild(item);
    }
    el.querySelector('[data-a=save]').onclick = () => this.showHome();
    this.root.appendChild(el);
    this.addCornerButtons();
  }

  initHints(on) {
    this.hintsOn = on;
    this.coached = null;
    this.openingTip = null;
    this.shownHints = new Set();
    this.hintUntil = 0;
    this.actions = new Set();
  }
  onPlayerAction(kind) { this.actions?.add(kind); }
  coachGroup(group, message) {
    const el = group && this.hud.cards.querySelector('.card-group.' + group);
    if (this.coached === el) return;
    if (this.coached) delete this.coached.dataset.coach;
    this.coached = el;
    if (el) el.dataset.coach = message;
  }
  updateHints(game) {
    if (!this.hintsOn || this.tut) return;
    const {prompt} = this.hud;
    const t = game.t;
    if (this.guideId || this.panel || game.over) {
      this.coachGroup(null);
      if (!this.guideId) prompt.hidden = true;
      return;
    }
    const mine = game.occupied[0].size;
    const canDefend = this.hud.cards.querySelector('.card-group.def');
    const canAttack = this.hud.cards.querySelector('.card-group.atk');
    const opening = (group, callout, message) => {
      this.openingTip = group;
      this.coachGroup(group, callout);
      prompt.classList.add('guided');
      if (prompt.textContent !== message) prompt.textContent = message;
      prompt.hidden = false;
    };
    if (game.awaitingPlay) {
      if (canDefend) return opening('def', 'Place a defender', 'Protect your blue bunker. Play a defense card to start the clock.');
      return opening('atk', 'Send an attacker', 'Attack the red bunker on the right. Play a card to begin.');
    }
    if (canDefend && !mine && t < 14)
      return opening('def', 'Place a defender', 'Guard your bunker. Click a defender card, then a green tile on the left.');
    if (canAttack && !game.players[0].sent && t >= 10 && t < 35)
      return opening('atk', 'Launch an attack', 'Tap two attackers, then click a glowing path on the right.');
    if (this.openingTip) {
      this.openingTip = null;
      this.coachGroup(null);
      prompt.hidden = true;
    }
    if (t < this.hintUntil) return;
    prompt.hidden = true;
    const ready = id => this.cardEls[id] && game.cooldownLeft(0,id) <= 0 && game.players[0].energy >= game.cardCost(0,id);
    const tip = (key,text,condition) => {
      if (!condition || this.shownHints.has(key) || t < this.hintUntil) return;
      this.shownHints.add(key);
      this.hintUntil = t + 6;
      prompt.classList.add('guided');
      prompt.textContent = text;
      prompt.hidden = false;
    };
    tip('placed','Defender ready! Cover the other paths before the first swarm.',mine > 0 && mine < 3 && t < 5 && !game.players[0].sent);
    tip('fog','Try Fog of War on the red lane your troops are using →',ready('fog') && !this.actions.has('fog') && game.units.some(u=>u.side===1 && !u.neutral));
    tip('cry','Incoming swarm! Cast War Cry to boost your defenders.',mine && ready('warcry') && !this.actions.has('warcry') && game.units.filter(u=>u.side===0).length>=3);
    tip('upgrade','Click a defender to upgrade, change targets or sell.',t>22 && mine && !this.actions.has('panel'));
    tip('slots',`Cover all three lanes. You can place ${CONFIG.global.buildSpotsPerSide} defenders.`,t>36 && mine>0);
    tip('income','Soul income is rising. Try sending a mixed squad.',t>=CONFIG.global.incomeRampStart && !this.actions.has('group') && this.hud.cards.querySelector('.atk'));
    tip('frenzy','Frenzy! Stronger attackers. Highest health percentage wins at zero.',game.frenzy()>0);
  }

  // ================= RESULTS =================
  showResults(game, award) {
    this.closePanel();
    this.hud.prompt.hidden = true;
    this.screen = 'results';
    const won = game.winner === 0, draw = game.winner === -1;
    const me = game.players[0];
    const el = $(`<div class="screen results ${won ? 'win' : 'lose'}">
      <h1>${draw ? 'DRAW' : won ? 'VICTORY!' : 'DEFEAT'}</h1>

      ${game.endReason === 'time' ? `<div class="font">Bunker health · ${game.players.map(p => p.bunkerHp + '/' + p.bunkerMax + ' (' + Math.round(100 * p.bunkerHp / p.bunkerMax) + '%)').join(' vs ')}</div>` : ''}
      <div class="stats">
        <div><b>${fmtTime(game.t)}</b>Match time</div>
        <div><b>${Math.round(me.damageDealt)}</b>Bunker damage</div>
        <div><b>${me.kills}</b>Undead killed</div>
        <div><b>${me.sent}</b>Undead sent</div>
      </div>
      ${award ? `<div class="reward" data-coins>
        ${award.breakdown.map(([n, v]) => `<div><span>${n}</span><b>+${v}</b></div>`).join('')}
        <div class="total"><span>Coins earned</span><b>🪙 +${award.coins}</b></div>
      </div>
      <div class="font" style="font-size:20px;color:#a8f07a">+${award.xpGained} XP${award.levelsGained ? ` · Rank up! → ${progress.level}` : ''}</div>
      ${award.newArenas.length ? `<div class="font" style="font-size:20px;color:#ffd84a">New arena unlocked: ${award.newArenas.map(a => a.name).join(', ')}!</div>` : ''}
      ` : '<div class="font">Practice complete · Your record is unchanged</div>'}
      <div class="menu-row"><button class="btn" data-a="rematch">↻ Rematch</button><button class="btn blue" data-a="shop">🛒 Shop</button><button class="btn grey" data-a="menu">Home</button></div>
    </div>`);
    if (game.guidedReplay) {
      el.querySelector('[data-a=shop]').remove();
      el.querySelector('[data-a=rematch]').onclick = () => this.app.startMatch([], {guidedReplay:true});
      el.querySelector('[data-a=menu]').onclick = () => this.app.toMenu();
      this.root.appendChild(el);
      return;
    }
    setTimeout(() => this.app.audio.play('coins'), 1400);
    if (game.guided) {
      const next = $('<button class="btn" data-a="continue">Continue to Shop ›</button>');
      next.onclick = () => this.afterFirstBattle();
      el.querySelector('.menu-row').replaceChildren(next);
      this.root.appendChild(el);
      return;
    }
    el.querySelector('[data-a=rematch]').onclick = () => { this.app.audio.play('click'); this.app.startMatch(fillHand(progress.hand)); };
    el.querySelector('[data-a=shop]').onclick = () => { this.app.toMenu(); this.showShop(); };
    el.querySelector('[data-a=menu]').onclick = () => { this.app.toMenu(); };
    this.root.appendChild(el);
  }
}

function laneLen(l) { return LANE_LEN_WORD[l]; }
