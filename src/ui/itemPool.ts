// Crate pool picker: which weapons random crates may roll (room create popup, versus lobby, solo setup).
// A grid of every weapon icon as toggles + presets. At least 2 stay on; all on = the default pool (null).
import './itemPool.css';
import { ICONS, ITEMS, ITEM_LIST, ITEM_PRESETS, sanitizeItemPool, type ItemId } from '../game/items';
import { openPopup } from './popup';

const ALL = ITEM_LIST.map((i) => i.id);
const esc = (t: string) => t.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

/** Section markup (label + presets + grid). `pool` null = every item. */
export function itemPoolHtml(pool: readonly ItemId[] | null | undefined, label = 'Weapons in crates'): string {
  const on = new Set(pool && pool.length ? pool : ALL);
  return `<div class="ipool" data-ipool>
    <div class="ipool-hd"><span class="pp-label">${esc(label)}</span><span class="ipool-n"></span></div>
    <div class="ipool-presets">${ITEM_PRESETS.map((p) => `<button type="button" data-pre="${p.id}">${esc(p.name)}</button>`).join('')}</div>
    <div class="ipool-grid">${ITEM_LIST.map(
      (it) =>
        `<button type="button" class="ipool-it ${on.has(it.id) ? 'on' : ''}" data-it="${it.id}" style="--ic:${it.color}" aria-pressed="${on.has(it.id)}" title="${esc(it.name)} · ${esc(it.hint)}"><i>${ICONS[it.id]}</i><b>${esc(it.name)}</b></button>`,
    ).join('')}</div>
    <p class="ipool-msg" aria-live="polite"></p>
  </div>`;
}

/**
 * Wires a section rendered by itemPoolHtml inside `root`. `onChange` gets the sanitised pool (null = every item).
 * Returns a setter to push an outside change (e.g. the host edited it in the lobby) into the grid.
 */
export function bindItemPool(root: HTMLElement, onChange: (pool: ItemId[] | null) => void): (pool: readonly ItemId[] | null | undefined) => void {
  const box = root.querySelector<HTMLElement>('[data-ipool]');
  if (!box) return () => {};
  const btns = [...box.querySelectorAll<HTMLButtonElement>('.ipool-it')];
  const msg = box.querySelector<HTMLElement>('.ipool-msg')!;
  const count = box.querySelector<HTMLElement>('.ipool-n')!;
  const current = () => btns.filter((b) => b.classList.contains('on')).map((b) => b.dataset.it as ItemId);
  const paint = (ids: readonly ItemId[]) => {
    const set = new Set(ids);
    for (const b of btns) {
      const v = set.has(b.dataset.it as ItemId);
      b.classList.toggle('on', v);
      b.setAttribute('aria-pressed', String(v));
    }
    count.textContent = set.size === ALL.length ? 'ALL' : `${set.size} / ${ALL.length}`;
    for (const p of box.querySelectorAll<HTMLButtonElement>('[data-pre]')) {
      const pre = ITEM_PRESETS.find((x) => x.id === p.dataset.pre)!;
      p.classList.toggle('on', pre.items.length === set.size && pre.items.every((i) => set.has(i)));
    }
  };
  const commit = () => {
    paint(current());
    onChange(sanitizeItemPool(current()));
  };
  for (const b of btns)
    b.addEventListener('click', () => {
      if (b.classList.contains('on') && current().length <= 2) {
        msg.textContent = 'Keep at least 2 weapons';
        box.classList.remove('shake');
        void box.offsetWidth;
        box.classList.add('shake');
        return;
      }
      msg.textContent = '';
      b.classList.toggle('on');
      commit();
    });
  for (const p of box.querySelectorAll<HTMLButtonElement>('[data-pre]'))
    p.addEventListener('click', () => {
      msg.textContent = '';
      paint(ITEM_PRESETS.find((x) => x.id === p.dataset.pre)!.items);
      commit();
    });
  const set = (pool: readonly ItemId[] | null | undefined) => paint(pool && pool.length ? pool : ALL);
  set(sanitizeItemPool(current()) ?? ALL);
  return set;
}

/** Compact one-liner for a pool ("All weapons" / "6 weapons: HOUND, ..."). */
export function itemPoolSummary(pool: readonly ItemId[] | null | undefined): string {
  if (!pool || !pool.length || pool.length >= ALL.length) return 'All weapons';
  return `${pool.length} weapons: ${pool.map((i) => ITEMS[i].name).join(', ')}`;
}

/**
 * Popup with the picker (the versus lobby's "Weapons" button, solo setup). `editable` false = read-only view
 * for guests. `onSave` runs on Done with the sanitised pool.
 */
export function openItemPoolPopup(pool: readonly ItemId[] | null | undefined, onSave: (pool: ItemId[] | null) => void, editable = true): void {
  let next: ItemId[] | null = pool ? [...pool] : null;
  const p = openPopup({
    title: 'Weapons',
    kicker: editable ? 'What random crates can drop' : 'Set by the host',
    size: 'lg',
    className: `ipool-pop ${editable ? '' : 'ro'}`,
    body: itemPoolHtml(pool, 'Crate pool'),
    actions: editable ? [{ label: 'Cancel' }, { label: 'Done', primary: true, run: () => onSave(next) }] : [{ label: 'Close', primary: true }],
  });
  bindItemPool(p.body, (v) => (next = v));
}

/**
 * Versus lobby "Weapons" button: the host edits the room's crate pool (sent as a lobby action; the room update
 * echoes it to everyone), guests get a read-only view of the host's pick.
 */
export function openRoomWeapons(net: { room: { items?: ItemId[] } | null; isHost: boolean; setRoomItems(items: ItemId[] | null): void }): void {
  openItemPoolPopup(net.room?.items ?? null, (v) => net.setRoomItems(v), net.isHost);
}
