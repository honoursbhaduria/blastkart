import type { Kart } from '../kart';
import type { ItemId } from '../items';
import type { GameMode, ModeContext } from './types';
import { C, KartMarker, clearTeams, esc, rankByScore, widget } from './common';

const BOUNTY_MIN = 3;

/**
 * Free-For-All: every kart for itself, score = eliminations (WeaponSystem's default scoring).
 * Twist, the BOUNTY: the outright leader (3+ points) is marked with a gold ring and is worth +1 bonus to whoever takes them out.
 */
export class FreeForAll implements GameMode {
  id = 'ffa';
  name = 'Free-For-All';
  description = 'Every kart for itself. The leader wears a gold bounty ring: take them out for a bonus point.';
  /** current bounty target (outright leader with BOUNTY_MIN+ points) */
  bounty: Kart | null = null;
  stats = { bountiesClaimed: 0 };
  private ring: KartMarker | null = null;
  private announced: Kart | null = null;
  teams = 0;
  private el: HTMLElement | null = null;
  private lastHtml = '';

  setup(ctx: ModeContext) {
    clearTeams(ctx.karts);
    this.bounty = null;
    this.stats = { bountiesClaimed: 0 };
    this.el = widget(ctx, 'md-ffa');
    this.ring = new KartMarker(ctx.scene, C.gold, true);
  }

  update(dt: number, ctx: ModeContext) {
    if (!this.el) return;
    const ranked = rankByScore(ctx.karts);
    const top = ranked[0];
    const prev = this.bounty;
    this.bounty = top && top.score >= BOUNTY_MIN && (!ranked[1] || ranked[1].score < top.score) ? top : null;
    if (this.bounty && this.bounty !== prev && this.bounty !== this.announced) {
      this.announced = this.bounty;
      ctx.toast(this.bounty === ctx.player ? 'YOU HAVE A BOUNTY ON YOU' : `BOUNTY ON ${this.bounty.name.toUpperCase()}`);
    }
    if (this.ring) {
      if (this.bounty) this.ring.update(dt, this.bounty);
      else this.ring.group.visible = false;
    }
    const html = top && top.score > 0
      ? `<span class="lb">${this.bounty ? 'BOUNTY' : 'LEADER'}</span><b>${esc(top.name)}</b><span class="v">${top.score}</span>`
      : `<span class="lb">FREE-FOR-ALL</span><b>FIRST BLOOD OPEN</b>`;
    if (html !== this.lastHtml) {
      this.el.innerHTML = html;
      this.el.classList.toggle('me', top === ctx.player && top.score > 0);
      this.el.classList.toggle('bounty', !!this.bounty);
      this.lastHtml = html;
    }
  }

  onKill(killer: Kart | null, victim: Kart, _w: ItemId | 'wall', ctx: ModeContext) {
    if (victim === this.bounty && killer && killer !== victim) {
      killer.score += 1;
      this.stats.bountiesClaimed++;
      this.bounty = null;
      this.announced = null;
      ctx.fx.pickupSparkle(victim.pos.clone().setY(1), C.gold);
      if (killer === ctx.player) {
        ctx.toast('BOUNTY CLAIMED +2');
        ctx.sound('pickup');
      }
    }
  }

  rank(karts: Kart[]) {
    return rankByScore(karts);
  }

  status(ctx: ModeContext) {
    const top = rankByScore(ctx.karts)[0];
    return top ? `${top.name} leads with ${top.score}` : '';
  }

  dispose(ctx: ModeContext) {
    this.ring?.dispose(ctx.scene);
    this.ring = null;
    this.el?.remove();
    this.el = null;
  }
}
