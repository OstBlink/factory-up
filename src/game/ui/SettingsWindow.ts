// Окна «Настройки» (звук, громкость звуков, управление) и «Управление» (список клавиш).
// Одни и те же окна открываются из главного меню и из паузы; затемнение под ними рисует сама сцена.

import Phaser from 'phaser';
import { COLORS } from '../balance';
import { getVolume, isSoundOn, setVolume, Sound, toggleSound } from '../Sound';
import { track } from '../Telemetry';
import { CONTROLS, CONTROLS_ROW_H, addControlsList } from './ControlsList';
import { makeButton, makePanel, makeSlider, textStyle } from './widgets';
import type { Button } from './widgets';

const SETTINGS_W = 360;
const SETTINGS_H = 300;
const CONTROLS_W = 560;
const BUTTON_H = 42;
/** Прозрачность подписей громкости, пока звук выключен. */
const DISABLED_ALPHA = 0.45;

export interface SettingsActions {
  /** Открыть список управления. */
  onControls: () => void;
  /** Закрыть окно (в меню — к кнопкам меню, в паузе — к окну паузы). */
  onClose: () => void;
  /** Перерисовать окно (после переключения звука). */
  refresh: () => void;
}

/** Окно настроек по центру экрана. Возвращает объекты окна и кнопку «Управление» (на неё показывает обучение). */
export function addSettingsWindow(
  scene: Phaser.Scene, w: number, h: number, actions: SettingsActions,
): { objects: Phaser.GameObjects.GameObject[]; controlsButton: Button } {
  const x = Math.round(w / 2 - SETTINGS_W / 2);
  const y = Math.round(h / 2 - SETTINGS_H / 2);
  const bw = SETTINGS_W - 40;
  const panel = makePanel(scene, SETTINGS_W, SETTINGS_H, 0.98).setPosition(x, y).setStrokeStyle(2, COLORS.accent);
  const title = scene.add.text(w / 2, y + 34, 'Настройки', textStyle(26, COLORS.accentText, true)).setOrigin(0.5);

  const sound = makeButton(scene, isSoundOn() ? 'Звук: вкл' : 'Звук: выкл', bw, BUTTON_H, () => {
    toggleSound();
    track('setting_changed', { setting: 'sound', value: isSoundOn() });
    Sound.click();
    actions.refresh();
  }, 16);
  sound.container.setPosition(x + 20, y + 66);
  sound.setActive(isSoundOn());

  const volumeLabel = scene.add.text(x + 20, y + 124, 'Громкость звуков', textStyle(15, COLORS.text, true));
  const percent = (v: number) => `${Math.round(v * 100)}%`;
  const volumeValue = scene.add.text(x + SETTINGS_W - 20, y + 124, percent(getVolume()), textStyle(15, COLORS.accentText, true)).setOrigin(1, 0);
  const slider = makeSlider(scene, bw - 20, getVolume(), (v) => {
    setVolume(v);
    volumeValue.setText(percent(v));
  }, () => Sound.click()); // после отпускания — пробный звук на новой громкости
  slider.setPosition(x + 30, y + 162);
  if (!isSoundOn()) for (const o of [volumeLabel, volumeValue, slider]) o.setAlpha(DISABLED_ALPHA);

  const controlsButton = makeButton(scene, 'Управление', bw, BUTTON_H, actions.onControls, 16);
  controlsButton.container.setPosition(x + 20, y + 190);
  const close = makeButton(scene, 'Назад (Esc)', bw, BUTTON_H, actions.onClose, 16);
  close.container.setPosition(x + 20, y + 242);

  return {
    objects: [panel, title, sound.container, volumeLabel, volumeValue, slider, controlsButton.container, close.container],
    controlsButton,
  };
}

/** Окно со списком управления и кнопкой «Назад». */
export function addControlsWindow(scene: Phaser.Scene, w: number, h: number, onBack: () => void): Phaser.GameObjects.GameObject[] {
  const panelH = 76 + CONTROLS.length * CONTROLS_ROW_H + BUTTON_H + 30;
  const x = Math.round(w / 2 - CONTROLS_W / 2);
  const y = Math.round(h / 2 - panelH / 2);
  const panel = makePanel(scene, CONTROLS_W, panelH, 0.98).setPosition(x, y).setStrokeStyle(2, COLORS.accent);
  const title = scene.add.text(w / 2, y + 36, 'Управление', textStyle(26, COLORS.accentText, true)).setOrigin(0.5);
  const back = makeButton(scene, 'Назад (Esc)', 160, BUTTON_H, onBack, 15);
  back.container.setPosition(Math.round(w / 2 - 80), y + panelH - BUTTON_H - 16);
  return [panel, title, ...addControlsList(scene, x + 24, y + 70, CONTROLS_W - 44), back.container];
}
