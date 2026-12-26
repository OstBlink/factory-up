// Уведомления о полученных достижениях: карточка выезжает сверху экрана, висит и уезжает обратно.
// Одновременно — не больше двух. Если за раз получено больше четырёх, после четвёртой вместо остальных
// показывается одна надпись «И ещё U достижений получено» — чтобы не загромождать экран.

import Phaser from 'phaser';
import { COLORS } from '../balance';
import { achievements } from '../sim/Achievements';
import { Sound } from '../Sound';
import { addAchievementIcon, makeAchievementCard } from './AchievementCard';
import { makeAttentionRing, makePanel, pulseRing, textStyle } from './widgets';

const TOAST_W = 360;
const TOP = 12;
const GAP = 8;
/** Выезд и уезд, мс (Ease In), и сколько карточка висит, мс. */
const SLIDE_MS = 300;
const HOLD_MS = 3000;
/** Сколько карточек одновременно и сколько всего подряд до итоговой надписи. */
const PER_WAVE = 2;
const MAX_IN_ROW = 4;
const DEPTH = 85;

export class AchievementToasts {
  private queue: string[] = [];
  /** Сколько карточек сейчас на экране. */
  private active = 0;
  /** Сколько карточек показано подряд, без перерыва (до итоговой надписи). */
  private shownInRow = 0;

  constructor(private scene: Phaser.Scene) {}

  /** Новые достижения — в очередь. */
  push(ids: string[]): void {
    this.queue.push(...ids);
    this.next();
  }

  private next(): void {
    if (this.active > 0) return;
    if (this.queue.length === 0) {
      this.shownInRow = 0;
      return;
    }
    if (this.shownInRow >= MAX_IN_ROW) {
      const rest = this.queue.length;
      this.queue = [];
      this.show([this.summary(rest)]);
      return;
    }
    const count = Math.min(PER_WAVE, MAX_IN_ROW - this.shownInRow, this.queue.length);
    const ids = this.queue.splice(0, count);
    this.shownInRow += count;
    const list = achievements();
    const cards = ids.map((id) => list.find((a) => a.id === id)).filter((a) => a !== undefined)
      .map((a) => {
        const card = makeAchievementCard(this.scene, a, TOAST_W, true);
        return { container: card.container, height: card.height };
      });
    this.show(cards);
  }

  /**
   * Карточки одной волны: выезжают сверху друг под другом, висят HOLD_MS и уезжают.
   * Вокруг каждой пульсирует рамка; звук — один на волну.
   */
  private show(cards: { container: Phaser.GameObjects.Container; height: number }[]): void {
    const x = Math.round(this.scene.scale.width / 2 - TOAST_W / 2);
    let y = TOP;
    Sound.achievement();
    for (const c of cards) {
      this.active++;
      const ring = makeAttentionRing(this.scene, COLORS.accent).setSize(TOAST_W, c.height).setPosition(TOAST_W / 2, c.height / 2);
      c.container.addAt(ring, 0);
      pulseRing(this.scene, ring, -1);
      const target = y;
      y += c.height + GAP;
      c.container.setDepth(DEPTH).setPosition(x, -c.height - GAP);
      const hidden = -c.height - GAP;
      this.scene.tweens.chain({
        targets: c.container,
        tweens: [
          { y: target, duration: SLIDE_MS, ease: 'Quad.easeIn' },
          { y: hidden, duration: SLIDE_MS, ease: 'Quad.easeIn', delay: HOLD_MS },
        ],
        onComplete: () => {
          this.scene.tweens.killTweensOf(ring);
          c.container.destroy();
          this.active--;
          this.next();
        },
      });
    }
  }

  /** Итоговая надпись вместо оставшихся карточек. */
  private summary(rest: number): { container: Phaser.GameObjects.Container; height: number } {
    const s = this.scene;
    const h = 72;
    const bg = makePanel(s, TOAST_W, h, 0.98).setStrokeStyle(2, COLORS.accent);
    const icon = addAchievementIcon(s, 'all', 10, 10, true);
    const text = s.add.text(72, h / 2, `И ещё ${rest} ${achievementsWord(rest)} получено`, textStyle(15, COLORS.accentText, true)).setOrigin(0, 0.5);
    return { container: s.add.container(0, 0, [bg, ...icon, text]), height: h };
  }
}

/** «достижение», «достижения» или «достижений» — по числу. */
function achievementsWord(n: number): string {
  const d = n % 10;
  const dd = n % 100;
  if (d === 1 && dd !== 11) return 'достижение';
  if (d >= 2 && d <= 4 && (dd < 12 || dd > 14)) return 'достижения';
  return 'достижений';
}
