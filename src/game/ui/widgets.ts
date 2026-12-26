// Мелкие строительные блоки интерфейса: стиль текста, панель, кнопка, форматирование чисел.

import Phaser from 'phaser';
import { COLORS, FONT } from '../balance';
import { FOCUS_ADJUST } from './FocusNav';

export function textStyle(size: number, color: string = COLORS.text, bold = false): Phaser.Types.GameObjects.Text.TextStyle {
  return {
    fontFamily: FONT,
    fontSize: `${size}px`,
    color,
    fontStyle: bold ? 'bold' : 'normal',
    resolution: Math.max(2, window.devicePixelRatio || 1),
  };
}

/** Опыт бывает дробным (из-за бонуса): мелкие числа с одной цифрой после запятой. */
export function formatNumber(v: number): string {
  if (v < 10) return String(Math.round(v * 10) / 10);
  return String(Math.round(v));
}

/** Время в виде мм:сс (или ч:мм:сс после часа игры). */
export function formatTime(seconds: number): string {
  const total = Math.floor(seconds);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const sec = total % 60;
  const mm = String(m).padStart(2, '0');
  const ss = String(sec).padStart(2, '0');
  return h > 0 ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
}

/** Панель: скруглённый прямоугольник с рамкой. Интерактивна, чтобы клик не «проваливался» на карту. */
export function makePanel(scene: Phaser.Scene, w: number, h: number, alpha = 0.96): Phaser.GameObjects.Rectangle {
  const r = scene.add.rectangle(0, 0, w, h, COLORS.panel, alpha).setOrigin(0, 0).setStrokeStyle(1, COLORS.panelBorder);
  r.setRounded(10);
  r.setInteractive();
  return r;
}

export interface Button {
  container: Phaser.GameObjects.Container;
  bg: Phaser.GameObjects.Rectangle;
  label: Phaser.GameObjects.Text;
  setActive(active: boolean): void;
  setEnabled(enabled: boolean): void;
  /** Новая надпись и иконка. `iconColor` — свой цвет иконки (иначе она красится как текст). */
  setLabel(text: string, icon?: string, iconColor?: number): void;
}

/** Анимация появления и исчезновения окон и всплывающих кнопок: длительность, мс, и сдвиг снизу, px. */
export const POPUP_MS = 160;
export const POPUP_SLIDE = 12;

/** Плавно показать: объект проявляется и «всплывает» снизу на место y. */
export function popIn(scene: Phaser.Scene, target: Phaser.GameObjects.Container, y: number): void {
  scene.tweens.killTweensOf(target);
  target.setVisible(true).setAlpha(0).setY(y + POPUP_SLIDE);
  scene.tweens.add({ targets: target, alpha: 1, y, duration: POPUP_MS, ease: 'Cubic.easeOut' });
}

/** Плавно спрятать: объект гаснет и уходит вниз от места y, затем скрывается (и возвращается на y). */
export function popOut(scene: Phaser.Scene, target: Phaser.GameObjects.Container, y: number): void {
  scene.tweens.killTweensOf(target);
  scene.tweens.add({
    targets: target, alpha: 0, y: y + POPUP_SLIDE, duration: POPUP_MS, ease: 'Cubic.easeIn',
    onComplete: () => target.setVisible(false).setY(y),
  });
}

/** Ползунок: высота полосы, радиус ручки и высота области, за которую можно схватить, px. */
const SLIDER_TRACK_H = 8;
const SLIDER_KNOB_R = 9;
const SLIDER_HIT_H = 26;
/** Шаг ползунка стрелками пульта. */
const SLIDER_KEY_STEP = 0.1;

/**
 * Ползунок значения от 0 до 1. Координаты — левый край полосы по центру по высоте.
 * onChange вызывается при каждом сдвиге, onRelease — когда кнопку мыши отпустили.
 */
export function makeSlider(
  scene: Phaser.Scene, w: number, value: number, onChange: (v: number) => void, onRelease?: () => void,
): Phaser.GameObjects.Container {
  const track = scene.add.rectangle(0, 0, w, SLIDER_TRACK_H, 0x000000, 0.5).setOrigin(0, 0.5);
  track.setRounded(SLIDER_TRACK_H / 2);
  const fill = scene.add.rectangle(0, 0, w, SLIDER_TRACK_H, COLORS.accent).setOrigin(0, 0.5);
  fill.setRounded(SLIDER_TRACK_H / 2);
  const knob = scene.add.circle(0, 0, SLIDER_KNOB_R, 0xffffff).setStrokeStyle(2, COLORS.accent);
  const hit = scene.add.rectangle(-SLIDER_KNOB_R, 0, w + 2 * SLIDER_KNOB_R, SLIDER_HIT_H, 0x000000, 0)
    .setOrigin(0, 0.5).setInteractive({ useHandCursor: true });
  const container = scene.add.container(0, 0, [track, fill, knob, hit]);

  let current = value;
  const show = (v: number) => {
    current = v;
    fill.setVisible(v > 0).setSize(Math.max(SLIDER_TRACK_H, w * v), SLIDER_TRACK_H);
    knob.setX(w * v);
  };
  let dragging = false;
  const setFrom = (pointer: Phaser.Input.Pointer) => {
    const v = Phaser.Math.Clamp((pointer.x - container.x) / w, 0, 1);
    show(v);
    onChange(v);
  };
  const move = (pointer: Phaser.Input.Pointer) => {
    if (dragging) setFrom(pointer);
  };
  const up = () => {
    if (!dragging) return;
    dragging = false;
    onRelease?.();
  };
  hit.on('pointerdown', (pointer: Phaser.Input.Pointer) => {
    if (!pointer.leftButtonDown()) return;
    dragging = true;
    setFrom(pointer);
  });
  // Пульт: стрелки влево/вправо двигают ручку (см. FocusNav).
  hit.setData(FOCUS_ADJUST, (step: number) => {
    const v = Phaser.Math.Clamp(Math.round(current / SLIDER_KEY_STEP + step) * SLIDER_KEY_STEP, 0, 1);
    show(v);
    onChange(v);
    onRelease?.();
  });
  scene.input.on('pointermove', move);
  scene.input.on('pointerup', up);
  container.once('destroy', () => {
    scene.input.off('pointermove', move);
    scene.input.off('pointerup', up);
  });
  show(value);
  return container;
}

/** Размер иконки на кнопке и отступ от неё до текста, px. Иконки рисуются в `BootScene` (`icon_*`). */
const BUTTON_ICON_SIZE = 18;
const BUTTON_ICON_GAP = 8;

/** Кнопка с подсветкой при наведении. Координаты — левый верхний угол. */
export function makeButton(
  scene: Phaser.Scene, text: string, w: number, h: number, onClick: () => void, fontSize = 14, icon?: string,
): Button {
  const container = scene.add.container(0, 0);
  const bg = scene.add.rectangle(0, 0, w, h, 0x222731, 1).setOrigin(0, 0).setStrokeStyle(1, COLORS.panelBorder);
  bg.setRounded(8);
  const label = scene.add.text(w / 2, h / 2, text, textStyle(fontSize)).setOrigin(0.5);
  const iconImg = scene.add.image(0, 0, icon ?? 'px').setDisplaySize(BUTTON_ICON_SIZE, BUTTON_ICON_SIZE);
  container.add([bg, iconImg, label]);

  let active = false;
  let enabled = true;
  let iconTint: number | undefined;
  // Иконка и текст вместе стоят по центру кнопки.
  const arrange = () => {
    iconImg.setVisible(icon !== undefined);
    if (icon === undefined) {
      label.setOrigin(0.5).setPosition(w / 2, h / 2);
      return;
    }
    const gap = label.text === '' ? 0 : BUTTON_ICON_GAP;
    const left = (w - (BUTTON_ICON_SIZE + gap + label.width)) / 2;
    iconImg.setPosition(left + BUTTON_ICON_SIZE / 2, h / 2);
    label.setOrigin(0, 0.5).setPosition(left + BUTTON_ICON_SIZE + gap, h / 2);
  };
  const paint = (hover: boolean) => {
    const fill = !enabled ? 0x1a1d24 : active ? 0x3a2c12 : hover ? 0x2c3240 : 0x222731;
    bg.setFillStyle(fill, 1);
    bg.setStrokeStyle(active ? 2 : 1, active ? COLORS.accent : COLORS.panelBorder);
    const color = !enabled ? COLORS.textDim : active ? COLORS.accentText : COLORS.text;
    label.setColor(color);
    iconImg.setTint(iconTint ?? Phaser.Display.Color.HexStringToColor(color).color);
  };
  arrange();
  paint(false);

  bg.setInteractive({ useHandCursor: true });
  bg.on('pointerover', () => paint(true));
  bg.on('pointerout', () => paint(false));
  bg.on('pointerdown', (pointer: Phaser.Input.Pointer) => {
    if (enabled && pointer.leftButtonDown()) onClick();
  });

  return {
    container,
    bg,
    label,
    setActive(value: boolean) {
      active = value;
      paint(false);
    },
    setEnabled(value: boolean) {
      enabled = value;
      paint(false);
    },
    setLabel(value: string, newIcon?: string, iconColor?: number) {
      label.setText(value);
      icon = newIcon;
      if (icon !== undefined) iconImg.setTexture(icon).setDisplaySize(BUTTON_ICON_SIZE, BUTTON_ICON_SIZE);
      iconTint = iconColor;
      arrange();
      paint(false);
    },
  };
}

/** Сколько длится проявление и исчезновение подсказки к кнопке, мс. */
const TOOLTIP_FADE_MS = 200;
/** Отступ подсказки от кнопки и от края экрана, px. */
const TOOLTIP_GAP = 8;
/** Одна подсказка на сцену — переиспользуется всеми кнопками. */
const tooltips = new WeakMap<Phaser.Scene, Phaser.GameObjects.Text>();

/**
 * Подсказка при наведении на кнопку: появляется без задержки над кнопкой (если не влезает — под ней),
 * проявляется и тает за TOOLTIP_FADE_MS.
 */
export function addTooltip(scene: Phaser.Scene, button: Button, text: string): void {
  button.bg.on('pointerover', () => showTooltip(scene, button, text));
  button.bg.on('pointerout', () => hideTooltip(scene));
  button.bg.on('pointerdown', () => hideTooltip(scene)); // кнопка могла исчезнуть после клика
}

function tooltipFor(scene: Phaser.Scene): Phaser.GameObjects.Text {
  let tip = tooltips.get(scene);
  if (!tip || !tip.scene) { // после перезапуска сцены старый объект уничтожен
    tip = scene.add.text(0, 0, '', {
      ...textStyle(13, COLORS.text), backgroundColor: '#0b0d12', padding: { x: 10, y: 6 }, wordWrap: { width: 280 },
    }).setDepth(95).setAlpha(0).setVisible(false);
    tooltips.set(scene, tip);
  }
  return tip;
}

function showTooltip(scene: Phaser.Scene, button: Button, text: string): void {
  const tip = tooltipFor(scene).setText(text);
  const b = button.container.getBounds();
  const x = Phaser.Math.Clamp(b.centerX - tip.width / 2, TOOLTIP_GAP, scene.scale.width - tip.width - TOOLTIP_GAP);
  const above = b.y - tip.height - TOOLTIP_GAP >= 0;
  tip.setPosition(Math.round(x), Math.round(above ? b.y - tip.height - TOOLTIP_GAP : b.bottom + TOOLTIP_GAP));
  scene.tweens.killTweensOf(tip);
  tip.setVisible(true);
  scene.tweens.add({ targets: tip, alpha: 1, duration: TOOLTIP_FADE_MS });
}

function hideTooltip(scene: Phaser.Scene): void {
  const tip = tooltips.get(scene);
  if (!tip || !tip.scene || !tip.visible) return;
  scene.tweens.killTweensOf(tip);
  scene.tweens.add({ targets: tip, alpha: 0, duration: TOOLTIP_FADE_MS, onComplete: () => tip.setVisible(false) });
}

/** Рамка «внимание»: расходящаяся и тающая обводка вокруг элемента. Размер задаётся через setSize. */
export function makeAttentionRing(scene: Phaser.Scene, color: number): Phaser.GameObjects.Rectangle {
  const ring = scene.add.rectangle(0, 0, 10, 10).setStrokeStyle(3, color).setVisible(false);
  ring.setRounded(12);
  return ring;
}

/** Запускает волну рамки: repeat = -1 — бесконечно, иначе столько дополнительных повторов. */
export function pulseRing(scene: Phaser.Scene, ring: Phaser.GameObjects.Rectangle, repeat: number): void {
  scene.tweens.killTweensOf(ring);
  ring.setVisible(true).setScale(1).setAlpha(1);
  // Рамка расходится на ~14 px с каждой стороны, независимо от размера элемента.
  scene.tweens.add({
    targets: ring,
    scaleX: 1 + 28 / ring.width,
    scaleY: 1 + 28 / ring.height,
    alpha: 0,
    duration: 1100,
    ease: 'Cubic.easeOut',
    repeat,
    onComplete: () => ring.setVisible(false),
  });
}

/** Останавливает волну рамки. */
export function stopRing(scene: Phaser.Scene, ring: Phaser.GameObjects.Rectangle): void {
  scene.tweens.killTweensOf(ring);
  ring.setVisible(false);
}
