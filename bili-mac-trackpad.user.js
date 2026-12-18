// ==UserScript==
// @name         B站 Mac 触控板极简手势控制（倍速 / 音量 / 进度 + UP主倍速记忆）
// @namespace    https://github.com/HJinTao/bilibili-mac-trackpad
// @version      1.3.0
// @description  专为 Mac 触控板打造的 B站播放器单手手势：全画面横滑调进度、左半屏竖滑调倍速、右半屏竖滑调音量；按 UP主 UID 自动记忆倍速，内置简洁设置面板支持自定义方向、分区与灵敏度，平时画面零遮挡。
// @author       HJinTao
// @license      MIT
// @homepageURL  https://github.com/HJinTao/bilibili-mac-trackpad
// @supportURL   https://github.com/HJinTao/bilibili-mac-trackpad/issues
// @match        *://www.bilibili.com/video/*
// @match        *://www.bilibili.com/list/*
// @match        *://www.bilibili.com/bangumi/play/*
// @match        *://www.bilibili.com/festival/*
// @icon         https://www.bilibili.com/favicon.ico
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_registerMenuCommand
// @grant        unsafeWindow
// @run-at       document-idle
// ==/UserScript==

(function () {
  'use strict';

  const pageWin = typeof unsafeWindow !== 'undefined' ? unsafeWindow : window;

  // ==================== 常量与默认配置 ====================
  const STORAGE_KEY_UP_RATES = 'bili_mac_tp_up_rates_v1';
  const STORAGE_KEY_CONFIG = 'bili_mac_tp_config_v1';

  const RATE_MIN = 0.5;
  const RATE_MAX_HARD = 4.0;

  // 触控板基准灵敏度阈值（针对 macOS DOM_DELTA_PIXEL 精细调校，可通过设置面板按 0.5x~2.0x 缩放）
  const BASE_PX_PER_RATE_STEP = 36;    // 标准灵敏度下每 36px 垂直位移变化 1 档倍速
  const BASE_PX_PER_VOL_STEP = 4.5;    // 标准灵敏度下每 4.5px 垂直位移变化 1% 音量
  const BASE_SEC_PER_SEEK_PX = 0.125;  // 标准灵敏度下每 8px 水平位移快进/快退 1 秒
  const MAX_FRAME_DELTA = 48;          // 单帧最大有效像素上限，防止猛划一下直接飞到极值
  const AXIS_LOCK_DEADZONE = 4;        // 起手方向锁定死区（px）
  const GESTURE_IDLE_MS = 140;         // 手势会话超时重置阈值（ms）
  const SEEK_COMMIT_MS = 100;          // 横滑停顿后提交视频跳转延迟（ms）
  const HUD_HIDE_MS = 750;             // 中央原生风格提示自动淡出时间（ms）

  // 默认按 macOS 系统默认（开启「自然滚动」，com.apple.swipescrolldirection = 1）校准：
  // 手指往上推 -> deltaY > 0 -> 增大倍速/音量；手指往右滑 -> deltaX < 0 -> 快进
  const DEFAULT_CONFIG = {
    invertY: true,              // true: deltaY > 0 为增加（开启自然滚动）；false: 关闭自然滚动
    invertX: true,              // true: deltaX < 0 为快进（开启自然滚动）；false: 关闭自然滚动
    swapZones: false,           // false: 左倍速 / 右音量；true: 左音量 / 右倍速
    rateStep: 0.1,              // 倍速步进：0.1 | 0.25
    rateMax: 4.0,               // 最高倍速：2.0 | 3.0 | 4.0
    seekSensitivity: 1.0,       // 进度横滑灵敏度（0.5 ~ 2.0）
    rateSensitivity: 1.0,       // 倍速竖滑灵敏度（0.5 ~ 2.0）
    volSensitivity: 1.0,        // 音量竖滑灵敏度（0.5 ~ 2.0）
    enableSeek: true,           // 启用全画面横滑调进度
    enableSpeed: true,          // 启用竖滑调倍速
    enableVolume: true,         // 启用竖滑调音量
    enableMomentumFilter: true, // 启用 macOS 惯性尾巴过滤
    rememberUpRate: true,       // 启用按 UP主自动记忆倍速
  };

  // ==================== 存储工具（兼容油猴与 localStorage 降级） ====================
  function readStore(key, fallback) {
    try {
      if (typeof GM_getValue === 'function') {
        const val = GM_getValue(key, null);
        if (val !== null && val !== undefined) {
          return typeof val === 'string' ? JSON.parse(val) : val;
        }
      }
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch (_) {
      return fallback;
    }
  }

  function writeStore(key, value) {
    try {
      if (typeof GM_setValue === 'function') {
        GM_setValue(key, value);
        return;
      }
      localStorage.setItem(key, JSON.stringify(value));
    } catch (_) {
      // ignore storage quota errors
    }
  }

  function clamp(val, min, max) {
    return Math.min(max, Math.max(min, val));
  }

  function sanitizeConfig(raw) {
    const src = raw && typeof raw === 'object' ? raw : {};
    const step = Number(src.rateStep) === 0.25 ? 0.25 : 0.1;
    const maxCandidate = Number(src.rateMax);
    const rateMax = maxCandidate === 2.0 || maxCandidate === 3.0 || maxCandidate === 4.0 ? maxCandidate : 4.0;
    const normSens = (val) => {
      const n = Number(val);
      return Number.isFinite(n) ? Math.round(clamp(n, 0.5, 2.0) * 10) / 10 : 1.0;
    };
    return {
      invertY: typeof src.invertY === 'boolean' ? src.invertY : DEFAULT_CONFIG.invertY,
      invertX: typeof src.invertX === 'boolean' ? src.invertX : DEFAULT_CONFIG.invertX,
      swapZones: typeof src.swapZones === 'boolean' ? src.swapZones : DEFAULT_CONFIG.swapZones,
      rateStep: step,
      rateMax,
      seekSensitivity: normSens(src.seekSensitivity),
      rateSensitivity: normSens(src.rateSensitivity),
      volSensitivity: normSens(src.volSensitivity),
      enableSeek: typeof src.enableSeek === 'boolean' ? src.enableSeek : DEFAULT_CONFIG.enableSeek,
      enableSpeed: typeof src.enableSpeed === 'boolean' ? src.enableSpeed : DEFAULT_CONFIG.enableSpeed,
      enableVolume: typeof src.enableVolume === 'boolean' ? src.enableVolume : DEFAULT_CONFIG.enableVolume,
      enableMomentumFilter:
        typeof src.enableMomentumFilter === 'boolean'
          ? src.enableMomentumFilter
          : DEFAULT_CONFIG.enableMomentumFilter,
      rememberUpRate:
        typeof src.rememberUpRate === 'boolean' ? src.rememberUpRate : DEFAULT_CONFIG.rememberUpRate,
    };
  }

  let config = sanitizeConfig(readStore(STORAGE_KEY_CONFIG, {}));

  function saveConfig() {
    writeStore(STORAGE_KEY_CONFIG, config);
  }

  function getRateMax() {
    return config ? config.rateMax : RATE_MAX_HARD;
  }

  function getUpRateMap() {
    const map = readStore(STORAGE_KEY_UP_RATES, {});
    return map && typeof map === 'object' ? map : {};
  }

  function saveUpRateMap(map) {
    writeStore(STORAGE_KEY_UP_RATES, map);
  }

  // 兼容旧版纯数字结构（{ uid: 1.6 }）与新版带名称结构（{ uid: { rate: 1.6, name, updatedAt } }）
  function parseRateEntry(raw) {
    if (typeof raw === 'number') {
      return Number.isFinite(raw) ? { rate: raw, name: '', updatedAt: 0 } : null;
    }
    if (raw && typeof raw === 'object') {
      const rate = Number(raw.rate);
      if (Number.isFinite(rate)) {
        return {
          rate,
          name: typeof raw.name === 'string' ? raw.name : '',
          updatedAt: Number(raw.updatedAt) || 0,
        };
      }
    }
    return null;
  }

  function getSavedRateForUp(upKey) {
    if (!upKey || !config.rememberUpRate) return 1.0;
    const map = getUpRateMap();
    const entry = parseRateEntry(map[upKey]);
    if (entry && entry.rate >= RATE_MIN && entry.rate <= RATE_MAX_HARD) {
      return roundRate(entry.rate);
    }
    return 1.0;
  }

  function saveRateForUp(upKey, rate, upName) {
    if (!upKey) return;
    const map = getUpRateMap();
    const normalized = roundRate(rate);
    if (Math.abs(normalized - 1.0) < 0.005) {
      if (Object.prototype.hasOwnProperty.call(map, upKey)) {
        delete map[upKey];
        saveUpRateMap(map);
      }
      return;
    }
    if (!config.rememberUpRate) return;
    const prev = parseRateEntry(map[upKey]);
    map[upKey] = {
      rate: normalized,
      name: (upName || currentUpName || (prev && prev.name) || '').trim(),
      updatedAt: Date.now(),
    };
    saveUpRateMap(map);
  }

  function backfillUpNameIfSaved(upKey, upName) {
    if (!upKey || !upName) return;
    const map = getUpRateMap();
    if (!Object.prototype.hasOwnProperty.call(map, upKey)) return;
    const prev = parseRateEntry(map[upKey]);
    if (!prev || prev.name === upName) return;
    map[upKey] = {
      rate: prev.rate,
      name: upName.trim(),
      updatedAt: prev.updatedAt || Date.now(),
    };
    saveUpRateMap(map);
  }

  // ==================== 数值格式化辅助 ====================
  function roundRate(val) {
    return Math.round(clamp(val, RATE_MIN, getRateMax()) * 100) / 100;
  }

  function escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function formatRate(rate) {
    const r = roundRate(rate);
    // 0.1 步进显示一位小数（如 1.0 / 1.6 / 2.0），若点了原生 1.25 / 0.75 则保留两位
    return Math.abs(r * 10 - Math.round(r * 10)) < 0.001
      ? r.toFixed(1)
      : r.toFixed(2).replace(/0$/, '');
  }

  function formatTime(sec) {
    if (!Number.isFinite(sec) || sec < 0) sec = 0;
    const total = Math.floor(sec);
    const h = Math.floor(total / 3600);
    const m = Math.floor((total % 3600) / 60);
    const s = total % 60;
    const mm = String(m).padStart(2, '0');
    const ss = String(s).padStart(2, '0');
    return h > 0 ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
  }

  // ==================== 运行时状态 ====================
  let currentVideoToken = '';
  let currentUpKey = '';      // 主键：UP主 UID（如 "123456"），番剧兜底 "bangumi:ss12345"
  let currentUpName = '';
  let currentTargetRate = 1.0;
  let userModifiedDuringResolve = false;
  let isApplyingRate = false;
  let isRightArrowHeld = false;
  let lastOutsideWheelAt = 0;

  const upCacheByVideo = new Map(); // videoId -> { key, name }
  let boundMedia = null;

  // 手势状态机
  const gesture = {
    active: false,
    axis: null,         // 'x' | 'y' | null
    zone: null,         // 'left' | 'right' | null
    initX: 0,
    initY: 0,
    accRatePx: 0,
    accVolPx: 0,
    seekBaseTime: 0,
    seekOffsetSec: 0,
    seekPendingTarget: null,
    seekCommitTimer: null,
    lastEventAt: 0,
    prevPrimarySigned: 0,
    prevAbsPrimary: 0,
    streakStartAbs: 0,
    decayStreak: 0,
    isMomentum: false,
  };

  // ==================== B站原生风格纯白 SVG 图标 ====================
  const HUD_ICONS = {
    volumeHigh: `<svg viewBox="0 0 24 24"><path d="M3.5 9.8v4.4c0 .88.72 1.6 1.6 1.6h2.7l3.95 3.16a1 1 0 0 0 1.62-.78V5.82a1 1 0 0 0-1.62-.78L7.8 8.2H5.1c-.88 0-1.6.72-1.6 1.6z"/><path d="M16.2 8.8a4.5 4.5 0 0 1 0 6.4M18.8 6.3a8 8 0 0 1 0 11.4" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>`,
    volumeLow: `<svg viewBox="0 0 24 24"><path d="M3.5 9.8v4.4c0 .88.72 1.6 1.6 1.6h2.7l3.95 3.16a1 1 0 0 0 1.62-.78V5.82a1 1 0 0 0-1.62-.78L7.8 8.2H5.1c-.88 0-1.6.72-1.6 1.6z"/><path d="M16.5 8.8a4.5 4.5 0 0 1 0 6.4" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>`,
    mute: `<svg viewBox="0 0 24 24"><path d="M3.5 9.8v4.4c0 .88.72 1.6 1.6 1.6h2.7l3.95 3.16a1 1 0 0 0 1.62-.78V5.82a1 1 0 0 0-1.62-.78L7.8 8.2H5.1c-.88 0-1.6.72-1.6 1.6z"/><path d="M16.2 9.5l4.6 5m0-5l-4.6 5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>`,
    speed: `<svg viewBox="0 0 24 24"><path d="M4.5 7.1a1 1 0 0 1 1.56-.83l6.1 4.13a1.68 1.68 0 0 1 0 3.2l-6.1 4.13A1 1 0 0 1 4.5 16.9V7.1zm8.2 0a1 1 0 0 1 1.56-.83l6.1 4.13a1.68 1.68 0 0 1 0 3.2l-6.1 4.13a1 1 0 0 1-1.56-.83V7.1z"/></svg>`,
    seekForward: `<svg viewBox="0 0 24 24"><path d="M4.5 7.1a1 1 0 0 1 1.56-.83l6.1 4.13a1.68 1.68 0 0 1 0 3.2l-6.1 4.13A1 1 0 0 1 4.5 16.9V7.1zm8.2 0a1 1 0 0 1 1.56-.83l6.1 4.13a1.68 1.68 0 0 1 0 3.2l-6.1 4.13a1 1 0 0 1-1.56-.83V7.1z"/></svg>`,
    seekBackward: `<svg viewBox="0 0 24 24"><path d="M19.5 7.1a1 1 0 0 0-1.56-.83l-6.1 4.13a1.68 1.68 0 0 0 0 3.2l6.1 4.13a1 1 0 0 0 1.56-.83V7.1zm-8.2 0a1 1 0 0 0-1.56-.83l-6.1 4.13a1.68 1.68 0 0 0 0 3.2l6.1 4.13a1 1 0 0 0 1.56-.83V7.1z"/></svg>`,
  };

  // ==================== DOM 获取与样式注入 ====================
  function injectStyles() {
    if (document.getElementById('bili-mac-tp-style')) return;
    const style = document.createElement('style');
    style.id = 'bili-mac-tp-style';
    style.textContent = `
      .bpx-player-container,
      .bpx-player-video-area {
        overscroll-behavior: none !important;
      }
      .bpx-player-ctrl-playbackrate-result {
        cursor: pointer;
        user-select: none;
      }
      /* 1:1 复刻 B站原生 .bpx-player-volume-hint 正中央扁平提示框 */
      .bili-mac-tp-hud {
        position: absolute;
        top: 50%;
        left: 50%;
        transform: translate(-50%, -50%);
        display: flex;
        align-items: center;
        justify-content: center;
        height: 44px;
        min-width: 98px;
        padding: 0 14px;
        box-sizing: border-box;
        border-radius: 4px;
        background: rgba(0, 0, 0, 0.75);
        color: #ffffff;
        font-family: PingFang SC, HarmonyOS_Regular, Helvetica Neue, Microsoft YaHei, sans-serif;
        font-size: 18px;
        font-weight: 400;
        line-height: 44px;
        font-variant-numeric: tabular-nums;
        white-space: nowrap;
        pointer-events: none;
        user-select: none;
        z-index: 9999;
        opacity: 0;
        visibility: hidden;
        transition: opacity 0.12s linear, visibility 0.12s linear;
      }
      .bili-mac-tp-hud.is-visible {
        opacity: 1;
        visibility: visible;
        transition: none;
      }
      .bili-mac-tp-hud-icon {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        width: 26px;
        height: 26px;
        margin-right: 6px;
        flex-shrink: 0;
        color: #ffffff;
      }
      .bili-mac-tp-hud-icon svg {
        width: 100%;
        height: 100%;
        fill: currentColor;
        display: block;
      }
      .bili-mac-tp-hud-text {
        color: #ffffff;
      }
      /* ==================== B站浅色卡片风设置弹窗 ==================== */
      .bili-mac-tp-modal-backdrop {
        position: fixed;
        inset: 0;
        z-index: 2147483640;
        background: rgba(0, 0, 0, 0.36);
        display: flex;
        align-items: center;
        justify-content: center;
        padding: 16px;
        box-sizing: border-box;
        font-family: PingFang SC, HarmonyOS_Regular, -apple-system, BlinkMacSystemFont, Helvetica Neue, Microsoft YaHei, sans-serif;
        -webkit-font-smoothing: antialiased;
      }
      .bili-mac-tp-modal {
        width: 516px;
        max-width: 100%;
        max-height: min(688px, 94vh);
        background: #ffffff;
        color: #18191c;
        border-radius: 12px;
        border: 1px solid #e3e5e7;
        box-shadow: 0 18px 48px rgba(0, 0, 0, 0.16);
        display: flex;
        flex-direction: column;
        overflow: hidden;
        box-sizing: border-box;
      }
      .bili-mac-tp-modal * {
        box-sizing: border-box;
      }
      .bili-mac-tp-modal-header {
        display: flex;
        align-items: center;
        justify-content: space-between;
        padding: 13px 20px 0;
      }
      .bili-mac-tp-modal-title {
        font-size: 15.5px;
        font-weight: 600;
        color: #18191c;
        line-height: 22px;
        display: flex;
        align-items: center;
        gap: 8px;
      }
      .bili-mac-tp-modal-close {
        width: 28px;
        height: 28px;
        border: none;
        border-radius: 6px;
        background: transparent;
        color: #61666d;
        font-size: 20px;
        line-height: 1;
        cursor: pointer;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        transition: background 0.15s ease, color 0.15s ease;
      }
      .bili-mac-tp-modal-close:hover {
        background: #f1f2f3;
        color: #18191c;
      }
      .bili-mac-tp-tabs {
        display: flex;
        align-items: center;
        gap: 24px;
        padding: 6px 20px 0;
        border-bottom: 1px solid #e3e5e7;
      }
      .bili-mac-tp-tab {
        position: relative;
        padding: 7px 2px 9px;
        border: none;
        background: transparent;
        color: #61666d;
        font-size: 13.5px;
        font-weight: 500;
        cursor: pointer;
        display: inline-flex;
        align-items: center;
        gap: 6px;
        transition: color 0.15s ease;
      }
      .bili-mac-tp-tab:hover {
        color: #18191c;
      }
      .bili-mac-tp-tab.is-active {
        color: #00aeec;
        font-weight: 600;
      }
      .bili-mac-tp-tab.is-active::after {
        content: '';
        position: absolute;
        left: 0;
        right: 0;
        bottom: -1px;
        height: 2.5px;
        border-radius: 2px;
        background: #00aeec;
      }
      .bili-mac-tp-tab-badge {
        min-width: 18px;
        height: 18px;
        padding: 0 5px;
        border-radius: 9px;
        background: #f1f2f3;
        color: #61666d;
        font-size: 11px;
        font-weight: 600;
        font-variant-numeric: tabular-nums;
        display: inline-flex;
        align-items: center;
        justify-content: center;
      }
      .bili-mac-tp-tab.is-active .bili-mac-tp-tab-badge {
        background: rgba(0, 174, 236, 0.12);
        color: #00aeec;
      }
      .bili-mac-tp-modal-body {
        padding: 10px 18px 11px;
        overflow-y: auto;
        flex: 1;
        display: flex;
        flex-direction: column;
        gap: 8px;
      }
      .bili-mac-tp-group {
        background: #f6f7f8;
        border-radius: 8px;
        padding: 9px 13px;
        display: flex;
        flex-direction: column;
        gap: 7px;
      }
      .bili-mac-tp-group-title {
        font-size: 11.5px;
        font-weight: 600;
        color: #9499a0;
        line-height: 15px;
      }
      .bili-mac-tp-row {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 12px;
        min-height: 26px;
      }
      .bili-mac-tp-label-col {
        display: flex;
        align-items: center;
        gap: 6px;
        min-width: 0;
      }
      .bili-mac-tp-label {
        font-size: 13px;
        font-weight: 500;
        color: #18191c;
        line-height: 18px;
      }
      .bili-mac-tp-hint {
        font-size: 11px;
        color: #9499a0;
        line-height: 15px;
      }
      .bili-mac-tp-seg {
        display: inline-flex;
        background: #e3e5e7;
        border-radius: 6px;
        padding: 2px;
        gap: 2px;
        flex-shrink: 0;
      }
      .bili-mac-tp-seg-btn {
        border: none;
        border-radius: 5px;
        padding: 4px 10px;
        font-size: 12px;
        font-weight: 500;
        color: #61666d;
        background: transparent;
        cursor: pointer;
        white-space: nowrap;
        transition: background 0.15s ease, color 0.15s ease, box-shadow 0.15s ease;
      }
      .bili-mac-tp-seg-btn:hover {
        color: #18191c;
      }
      .bili-mac-tp-seg-btn.is-active {
        background: #ffffff;
        color: #00aeec;
        font-weight: 600;
        box-shadow: 0 1px 2px rgba(0, 0, 0, 0.08);
      }
      .bili-mac-tp-pill-row {
        display: flex;
        gap: 8px;
        flex-wrap: wrap;
      }
      .bili-mac-tp-axis-btn {
        flex: 1;
        min-width: 160px;
        display: flex;
        align-items: center;
        justify-content: space-between;
        padding: 6px 10px;
        border-radius: 6px;
        border: 1px solid #e3e5e7;
        background: #ffffff;
        color: #18191c;
        font-size: 12px;
        cursor: pointer;
        transition: border-color 0.15s ease, background 0.15s ease;
      }
      .bili-mac-tp-axis-btn:hover {
        border-color: #00aeec;
      }
      .bili-mac-tp-axis-val {
        color: #00aeec;
        font-weight: 600;
      }
      .bili-mac-tp-switch {
        position: relative;
        width: 36px;
        height: 20px;
        border-radius: 10px;
        border: none;
        background: #c9ccd0;
        cursor: pointer;
        flex-shrink: 0;
        padding: 0;
        transition: background 0.18s ease;
      }
      .bili-mac-tp-switch::after {
        content: '';
        position: absolute;
        top: 2px;
        left: 2px;
        width: 16px;
        height: 16px;
        border-radius: 50%;
        background: #ffffff;
        box-shadow: 0 1px 3px rgba(0, 0, 0, 0.2);
        transition: transform 0.18s ease;
      }
      .bili-mac-tp-switch.is-on {
        background: #00aeec;
      }
      .bili-mac-tp-switch.is-on::after {
        transform: translateX(16px);
      }
      .bili-mac-tp-inline-pair {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 12px;
      }
      .bili-mac-tp-inline-item {
        display: flex;
        align-items: center;
        gap: 8px;
      }
      .bili-mac-tp-slider-row {
        display: grid;
        grid-template-columns: 74px 1fr 40px;
        align-items: center;
        gap: 10px;
        min-height: 20px;
      }
      .bili-mac-tp-slider-name {
        font-size: 13px;
        font-weight: 500;
        color: #18191c;
      }
      .bili-mac-tp-slider {
        -webkit-appearance: none;
        appearance: none;
        width: 100%;
        height: 4px;
        border-radius: 2px;
        background: #d8dce0;
        outline: none;
        cursor: pointer;
      }
      .bili-mac-tp-slider::-webkit-slider-thumb {
        -webkit-appearance: none;
        appearance: none;
        width: 14px;
        height: 14px;
        border-radius: 50%;
        background: #00aeec;
        border: 2px solid #ffffff;
        box-shadow: 0 1px 4px rgba(0, 0, 0, 0.25);
        cursor: pointer;
      }
      .bili-mac-tp-slider-val {
        text-align: right;
        font-size: 12.5px;
        font-weight: 600;
        color: #00aeec;
        font-variant-numeric: tabular-nums;
      }
      .bili-mac-tp-toggle-grid {
        display: grid;
        grid-template-columns: 1fr 1fr;
        gap: 7px;
      }
      .bili-mac-tp-toggle-cell {
        display: flex;
        align-items: center;
        justify-content: space-between;
        padding: 6px 10px;
        border-radius: 6px;
        background: #ffffff;
        border: 1px solid #eceef0;
      }
      .bili-mac-tp-toggle-cell span {
        font-size: 12.5px;
        font-weight: 500;
        color: #18191c;
      }
      .bili-mac-tp-up-bar {
        display: flex;
        align-items: center;
        justify-content: space-between;
        padding: 2px 0 4px;
      }
      .bili-mac-tp-up-summary {
        font-size: 13px;
        color: #61666d;
      }
      .bili-mac-tp-danger-link {
        border: none;
        background: transparent;
        color: #9499a0;
        font-size: 12.5px;
        font-weight: 500;
        cursor: pointer;
        padding: 4px 8px;
        border-radius: 5px;
        transition: color 0.15s ease, background 0.15s ease;
      }
      .bili-mac-tp-danger-link:hover,
      .bili-mac-tp-danger-link.is-confirm {
        color: #f85a54;
        background: rgba(248, 90, 84, 0.08);
      }
      .bili-mac-tp-up-list {
        display: flex;
        flex-direction: column;
        gap: 6px;
      }
      .bili-mac-tp-up-item {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 10px;
        padding: 9px 12px;
        border-radius: 8px;
        background: #f6f7f8;
        border: 1px solid transparent;
      }
      .bili-mac-tp-up-item.is-current {
        border-color: rgba(0, 174, 236, 0.35);
        background: rgba(0, 174, 236, 0.05);
      }
      .bili-mac-tp-up-meta {
        display: flex;
        flex-direction: column;
        gap: 2px;
        min-width: 0;
        flex: 1;
      }
      .bili-mac-tp-up-name-row {
        display: flex;
        align-items: center;
        gap: 6px;
        min-width: 0;
      }
      .bili-mac-tp-up-name {
        font-size: 13.5px;
        font-weight: 500;
        color: #18191c;
        text-decoration: none;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }
      a.bili-mac-tp-up-name:hover {
        color: #00aeec;
      }
      .bili-mac-tp-up-tag {
        padding: 1px 5px;
        border-radius: 4px;
        background: rgba(0, 174, 236, 0.12);
        color: #00aeec;
        font-size: 10.5px;
        font-weight: 600;
        flex-shrink: 0;
      }
      .bili-mac-tp-up-uid {
        font-size: 11.5px;
        color: #9499a0;
        font-variant-numeric: tabular-nums;
      }
      .bili-mac-tp-up-actions {
        display: flex;
        align-items: center;
        gap: 8px;
        flex-shrink: 0;
      }
      .bili-mac-tp-rate-pill {
        padding: 2px 8px;
        border-radius: 5px;
        background: #ffffff;
        border: 1px solid #e3e5e7;
        color: #00aeec;
        font-size: 12.5px;
        font-weight: 600;
        font-variant-numeric: tabular-nums;
      }
      .bili-mac-tp-del-btn {
        border: none;
        background: transparent;
        color: #9499a0;
        font-size: 12px;
        cursor: pointer;
        padding: 4px 6px;
        border-radius: 4px;
        transition: color 0.15s ease, background 0.15s ease;
      }
      .bili-mac-tp-del-btn:hover {
        color: #f85a54;
        background: rgba(248, 90, 84, 0.08);
      }
      .bili-mac-tp-empty {
        padding: 36px 16px;
        text-align: center;
        background: #f6f7f8;
        border-radius: 8px;
        display: flex;
        flex-direction: column;
        gap: 6px;
      }
      .bili-mac-tp-empty-title {
        font-size: 14px;
        font-weight: 500;
        color: #61666d;
      }
      .bili-mac-tp-empty-desc {
        font-size: 12px;
        color: #9499a0;
      }
      .bili-mac-tp-modal-footer {
        display: flex;
        align-items: center;
        justify-content: space-between;
        padding: 10px 20px;
        border-top: 1px solid #e3e5e7;
        background: #ffffff;
      }
      .bili-mac-tp-footer-tip {
        font-size: 12px;
        color: #9499a0;
      }
      .bili-mac-tp-footer-btns {
        display: flex;
        align-items: center;
        gap: 8px;
      }
      .bili-mac-tp-btn {
        height: 32px;
        padding: 0 14px;
        border-radius: 6px;
        font-size: 13px;
        font-weight: 500;
        cursor: pointer;
        border: 1px solid #e3e5e7;
        background: #ffffff;
        color: #61666d;
        transition: background 0.15s ease, color 0.15s ease, border-color 0.15s ease;
      }
      .bili-mac-tp-btn:hover {
        background: #f6f7f8;
        color: #18191c;
      }
      .bili-mac-tp-btn-primary {
        border-color: #00aeec;
        background: #00aeec;
        color: #ffffff;
      }
      .bili-mac-tp-btn-primary:hover {
        background: #009cd6;
        border-color: #009cd6;
        color: #ffffff;
      }
    `;
    document.head.appendChild(style);
  }

  function getVideoArea() {
    return document.querySelector('.bpx-player-video-area');
  }

  function getMediaElement() {
    return (
      document.querySelector('.bpx-player-video-wrap video') ||
      document.querySelector('.bpx-player-video-wrap bwp-video') ||
      document.querySelector('#bilibili-player video') ||
      document.querySelector('#bilibili-player bwp-video') ||
      document.querySelector('video')
    );
  }

  // ==================== B站原生风格中央提示框（复刻 .bpx-player-volume-hint） ====================
  let hudEl = null;
  let hudHideTimer = null;
  let lastHudIconKey = '';
  let nativeHintStyleSynced = false;

  function syncFromNativeVolumeHint(el) {
    if (nativeHintStyleSynced || !el || typeof pageWin.getComputedStyle !== 'function') return;
    const nativeHint = document.querySelector('.bpx-player-volume-hint');
    if (!nativeHint) return;
    try {
      const cs = pageWin.getComputedStyle(nativeHint);
      if (cs.backgroundColor && cs.backgroundColor !== 'rgba(0, 0, 0, 0)' && cs.backgroundColor !== 'transparent') {
        el.style.backgroundColor = cs.backgroundColor;
      }
      if (cs.borderRadius) el.style.borderRadius = cs.borderRadius;
      if (cs.fontFamily) el.style.fontFamily = cs.fontFamily;
      if (cs.height && parseFloat(cs.height) >= 32) {
        el.style.height = cs.height;
        el.style.lineHeight = cs.height;
      }

      const nativeText = nativeHint.querySelector('.bpx-player-volume-hint-text');
      const textEl = el.querySelector('.bili-mac-tp-hud-text');
      if (nativeText && textEl) {
        const tcs = pageWin.getComputedStyle(nativeText);
        if (tcs.fontSize && parseFloat(tcs.fontSize) >= 12) textEl.style.fontSize = tcs.fontSize;
        if (tcs.fontWeight) textEl.style.fontWeight = tcs.fontWeight;
        if (tcs.color) textEl.style.color = tcs.color;
      }

      const nativeIcon = nativeHint.querySelector('.bpx-player-volume-hint-icon');
      const iconEl = el.querySelector('.bili-mac-tp-hud-icon');
      if (nativeIcon && iconEl) {
        const ics = pageWin.getComputedStyle(nativeIcon);
        if (ics.width && parseFloat(ics.width) >= 16) iconEl.style.width = ics.width;
        if (ics.height && parseFloat(ics.height) >= 16) iconEl.style.height = ics.height;
        if (ics.marginRight && parseFloat(ics.marginRight) >= 0) iconEl.style.marginRight = ics.marginRight;
      }
      nativeHintStyleSynced = true;
    } catch (_) {
      // ignore computed style fallback
    }
  }

  function hideHudImmediate() {
    if (hudHideTimer) {
      clearTimeout(hudHideTimer);
      hudHideTimer = null;
    }
    if (hudEl) {
      hudEl.classList.remove('is-visible');
    }
  }

  function ensureHud() {
    const area = getVideoArea();
    if (!area) return null;
    if (!hudEl || !area.contains(hudEl)) {
      if (hudEl && hudEl.parentNode) hudEl.parentNode.removeChild(hudEl);
      hudEl = document.createElement('div');
      hudEl.className = 'bili-mac-tp-hud';
      hudEl.innerHTML = `
        <span class="bili-mac-tp-hud-icon"></span>
        <span class="bili-mac-tp-hud-text"></span>
      `;
      lastHudIconKey = '';
      nativeHintStyleSynced = false;
      area.appendChild(hudEl);
    }
    syncFromNativeVolumeHint(hudEl);
    return hudEl;
  }

  function showHud({ icon, text }) {
    const el = ensureHud();
    if (!el) return;

    if (icon && icon !== lastHudIconKey && HUD_ICONS[icon]) {
      const iconEl = el.querySelector('.bili-mac-tp-hud-icon');
      if (iconEl) iconEl.innerHTML = HUD_ICONS[icon];
      lastHudIconKey = icon;
    }
    const textEl = el.querySelector('.bili-mac-tp-hud-text');
    if (textEl) textEl.textContent = text;

    el.classList.add('is-visible');
    if (hudHideTimer) clearTimeout(hudHideTimer);
    hudHideTimer = setTimeout(() => {
      if (hudEl) hudEl.classList.remove('is-visible');
    }, HUD_HIDE_MS);
  }

  // ==================== 播放器倍速同步与原生按钮接管 ====================
  function syncNativeRateUI(rate) {
    const normalized = roundRate(rate);
    const resultEl = document.querySelector('.bpx-player-ctrl-playbackrate-result');
    if (resultEl) {
      const expectedText = Math.abs(normalized - 1.0) < 0.005 ? '倍速' : `${formatRate(normalized)}x`;
      if (resultEl.textContent !== expectedText) {
        resultEl.textContent = expectedText;
      }
      resultEl.title = currentUpName
        ? `当前 UP主（${currentUpName}）倍速：${formatRate(normalized)}x（单击恢复 1.0x）`
        : `当前倍速：${formatRate(normalized)}x（单击恢复 1.0x）`;
    }

    const items = document.querySelectorAll('.bpx-player-ctrl-playbackrate-menu-item');
    items.forEach((item) => {
      const itemVal = parseFloat(item.getAttribute('data-value'));
      if (Number.isFinite(itemVal) && Math.abs(itemVal - normalized) < 0.005) {
        item.classList.add('bpx-state-active');
      } else {
        item.classList.remove('bpx-state-active');
      }
    });
  }

  function applyRateToMedia(rate) {
    const media = getMediaElement();
    const normalized = roundRate(rate);
    currentTargetRate = normalized;

    if (media) {
      bindMediaEvents(media);
      try {
        if ('preservesPitch' in media) media.preservesPitch = true;
        if ('webkitPreservesPitch' in media) media.webkitPreservesPitch = true;
      } catch (_) {
        // ignore readonly pitch prop
      }
      if (Math.abs(media.playbackRate - normalized) > 0.005) {
        isApplyingRate = true;
        try {
          media.playbackRate = normalized;
        } finally {
          setTimeout(() => {
            isApplyingRate = false;
          }, 0);
        }
      }
    }
    syncNativeRateUI(normalized);
  }

  function setPlaybackRate(rate, { persist = true, hud = false } = {}) {
    const normalized = roundRate(rate);
    applyRateToMedia(normalized);
    if (persist) {
      userModifiedDuringResolve = true;
      if (currentUpKey) {
        saveRateForUp(currentUpKey, normalized);
      }
    }
    if (hud) {
      showHud({
        icon: 'speed',
        text: `${formatRate(normalized)}x`,
      });
    }
  }

  function bindMediaEvents(media) {
    if (!media || media === boundMedia) return;
    boundMedia = media;

    const guardRate = () => {
      if (isApplyingRate || isRightArrowHeld) return;
      if (Math.abs(media.playbackRate - currentTargetRate) > 0.01) {
        applyRateToMedia(currentTargetRate);
      } else {
        syncNativeRateUI(currentTargetRate);
      }
    };

    media.addEventListener('loadedmetadata', guardRate);
    media.addEventListener('canplay', guardRate);
    media.addEventListener('playing', guardRate);
    media.addEventListener('ratechange', () => {
      if (isApplyingRate || isRightArrowHeld) return;
      // 防止切分P、切清晰度或播放器内部把倍速静默重置回 1.0x
      if (Math.abs(media.playbackRate - currentTargetRate) > 0.01) {
        applyRateToMedia(currentTargetRate);
      }
    });
  }

  // ==================== UP主身份识别（适配 SPA 切视频与稍后再看连播） ====================
  function parseVideoIdFromLocation() {
    const path = location.pathname;
    const params = new URLSearchParams(location.search);

    const bvMatch = path.match(/\/video\/(BV[0-9A-Za-z]+)/i);
    if (bvMatch) return { type: 'bvid', id: bvMatch[1] };

    const avMatch = path.match(/\/video\/av(\d+)/i);
    if (avMatch) return { type: 'aid', id: avMatch[1] };

    const paramBvid = params.get('bvid');
    if (paramBvid && /^BV[0-9A-Za-z]+$/i.test(paramBvid)) {
      return { type: 'bvid', id: paramBvid };
    }

    const paramAid = params.get('aid') || params.get('oid');
    if (paramAid && /^\d+$/.test(paramAid)) {
      return { type: 'aid', id: paramAid };
    }

    const bangumiMatch = path.match(/\/bangumi\/play\/(ep\d+|ss\d+)/i);
    if (bangumiMatch) {
      return { type: 'bangumi', id: bangumiMatch[1].toLowerCase() };
    }

    return { type: 'unknown', id: path + location.search };
  }

  function extractUpFromInitialState(videoRef) {
    try {
      const st = pageWin.__INITIAL_STATE__;
      if (!st) return null;

      // 普通视频页或专题页
      const vd = st.videoData;
      if (vd && vd.owner && vd.owner.mid) {
        if (
          (videoRef.type === 'bvid' && vd.bvid && vd.bvid.toLowerCase() === videoRef.id.toLowerCase()) ||
          (videoRef.type === 'aid' && String(vd.aid) === String(videoRef.id))
        ) {
          return { key: String(vd.owner.mid), name: vd.owner.name || '' };
        }
      }

      // 稍后再看 / 收藏夹播放列表
      const resourceList = st.resourceList || st.mediaList;
      if (Array.isArray(resourceList) && videoRef.type === 'bvid') {
        const hit = resourceList.find(
          (item) => item && item.bv_id && item.bv_id.toLowerCase() === videoRef.id.toLowerCase()
        );
        if (hit && hit.upper && hit.upper.mid) {
          return { key: String(hit.upper.mid), name: hit.upper.name || '' };
        }
      }

      // 番剧页按剧集系列 season_id 兜底记忆
      if (videoRef.type === 'bangumi' && st.mediaInfo && st.mediaInfo.season_id) {
        return {
          key: `bangumi:ss${st.mediaInfo.season_id}`,
          name: st.mediaInfo.season_title || st.mediaInfo.title || '番剧',
        };
      }
    } catch (_) {
      // ignore cross-realm errors
    }
    return null;
  }

  function extractUpFromDom() {
    const selectors = [
      '.up-panel-container a.up-name[href*="space.bilibili.com/"]',
      '.up-info-container a.up-name[href*="space.bilibili.com/"]',
      '.membersinfo-upcard a[href*="space.bilibili.com/"]',
      '.up-detail-top a[href*="space.bilibili.com/"]',
      '#v_upinfo a[href*="space.bilibili.com/"]',
    ];
    for (const sel of selectors) {
      const link = document.querySelector(sel);
      if (link && link.href) {
        const m = link.href.match(/space\.bilibili\.com\/(\d+)/);
        if (m) {
          return { key: m[1], name: (link.textContent || '').trim() };
        }
      }
    }
    return null;
  }

  async function fetchUpFromBiliApi(videoRef) {
    if (videoRef.type !== 'bvid' && videoRef.type !== 'aid') return null;
    const query = videoRef.type === 'bvid' ? `bvid=${encodeURIComponent(videoRef.id)}` : `aid=${encodeURIComponent(videoRef.id)}`;
    try {
      const resp = await fetch(`https://api.bilibili.com/x/web-interface/view?${query}`, {
        credentials: 'include',
      });
      if (!resp.ok) return null;
      const json = await resp.json();
      const owner = json && json.code === 0 && json.data && json.data.owner;
      if (owner && owner.mid) {
        return { key: String(owner.mid), name: owner.name || '' };
      }
    } catch (_) {
      // fallback to DOM on network error
    }
    return null;
  }

  async function refreshCurrentVideoContext() {
    const videoRef = parseVideoIdFromLocation();
    const token = `${videoRef.type}:${videoRef.id}`;
    if (token === currentVideoToken) return;

    currentVideoToken = token;
    userModifiedDuringResolve = false;

    // 1. 优先命中内存缓存或精确匹配的 __INITIAL_STATE__（首屏 0 请求、0 延迟）
    let resolved = upCacheByVideo.get(token) || extractUpFromInitialState(videoRef);

    // 2. SPA 无刷新切视频时（__INITIAL_STATE__ 仍是旧视频），通过同源公开接口精准查询，杜绝读到旧视频残留 DOM
    if (!resolved && (videoRef.type === 'bvid' || videoRef.type === 'aid')) {
      resolved = await fetchUpFromBiliApi(videoRef);
      if (token !== currentVideoToken) return; // 期间用户又切了下一个视频
    }

    // 3. 兜底从 DOM 或番剧标识提取
    if (!resolved) {
      if (videoRef.type === 'bangumi') {
        resolved = { key: `bangumi:${videoRef.id}`, name: '番剧' };
      } else {
        resolved = extractUpFromDom();
      }
    }

    if (resolved && resolved.key) {
      upCacheByVideo.set(token, resolved);
      currentUpKey = resolved.key;
      currentUpName = resolved.name || '';
      if (currentUpName) {
        backfillUpNameIfSaved(currentUpKey, currentUpName);
      }
    } else {
      currentUpKey = '';
      currentUpName = '';
    }

    if (userModifiedDuringResolve) {
      // 如果在异步识别的几十毫秒内用户已经主动滑了倍速，保留用户刚调的值并存入该 UP主
      if (currentUpKey) saveRateForUp(currentUpKey, currentTargetRate, currentUpName);
      syncNativeRateUI(currentTargetRate);
    } else {
      const rememberedRate = config.rememberUpRate ? getSavedRateForUp(currentUpKey) : 1.0;
      applyRateToMedia(rememberedRate);
    }
  }

  // ==================== 进度、音量与倍速手势执行 ====================
  function commitPendingSeek() {
    if (gesture.seekCommitTimer) {
      clearTimeout(gesture.seekCommitTimer);
      gesture.seekCommitTimer = null;
    }
    if (gesture.seekPendingTarget === null) return;
    const media = getMediaElement();
    const target = gesture.seekPendingTarget;
    gesture.seekPendingTarget = null;
    if (media && Number.isFinite(target)) {
      try {
        media.currentTime = target;
      } catch (_) {
        // ignore seek error before metadata ready
      }
    }
  }

  function handleHorizontalSeek(dx) {
    const media = getMediaElement();
    if (!media || !Number.isFinite(media.duration) || media.duration <= 0) return;

    const signedDx = config.invertX ? -dx : dx;
    const secPerPx = BASE_SEC_PER_SEEK_PX * config.seekSensitivity;
    gesture.seekOffsetSec += signedDx * secPerPx;

    const target = clamp(gesture.seekBaseTime + gesture.seekOffsetSec, 0, Math.max(0, media.duration - 0.2));
    const actualDelta = target - gesture.seekBaseTime;
    gesture.seekPendingTarget = target;

    showHud({
      icon: actualDelta < 0 ? 'seekBackward' : 'seekForward',
      text: `${formatTime(target)} / ${formatTime(media.duration)}`,
    });

    if (gesture.seekCommitTimer) clearTimeout(gesture.seekCommitTimer);
    gesture.seekCommitTimer = setTimeout(commitPendingSeek, SEEK_COMMIT_MS);
  }

  function handleVerticalSpeed(dy) {
    // 开启自然滚动（invertY=true）：手指上推 deltaY > 0 -> upDelta > 0 -> 加速
    const upDelta = config.invertY ? dy : -dy;
    const pxPerStep = BASE_PX_PER_RATE_STEP / config.rateSensitivity;
    gesture.accRatePx += upDelta;

    const steps = Math.trunc(gesture.accRatePx / pxPerStep);
    if (steps === 0) return;

    gesture.accRatePx -= steps * pxPerStep;
    const step = config.rateStep === 0.25 ? 0.25 : 0.1;
    const snapped = Math.round((currentTargetRate + steps * step) / step) * step;
    const nextRate = roundRate(snapped);
    setPlaybackRate(nextRate, { persist: true, hud: true });
  }

  function handleVerticalVolume(dy) {
    const media = getMediaElement();
    if (!media) return;

    const upDelta = config.invertY ? dy : -dy;
    const pxPerStep = BASE_PX_PER_VOL_STEP / config.volSensitivity;
    gesture.accVolPx += upDelta;

    const steps = Math.trunc(gesture.accVolPx / pxPerStep);
    if (steps === 0) return;

    gesture.accVolPx -= steps * pxPerStep;
    const currentPct = media.muted ? 0 : Math.round(media.volume * 100);
    const nextPct = clamp(currentPct + steps, 0, 100);

    media.volume = nextPct / 100;
    if (nextPct > 0 && media.muted) {
      media.muted = false;
    }

    showHud({
      icon: nextPct === 0 ? 'mute' : nextPct < 50 ? 'volumeLow' : 'volumeHigh',
      text: nextPct === 0 ? '静音' : `${nextPct}%`,
    });
  }

  // ==================== Mac 触控板 Wheel 状态机 ====================
  function shouldInterceptWheel(e) {
    // 设置弹窗打开时完全放行滚轮
    if (settingsModalBackdrop) return false;
    // 所有手势均关闭时不拦截
    if (!config.enableSeek && !config.enableSpeed && !config.enableVolume) return false;
    // 放行双指缩放（ctrlKey）或按住 Command 的浏览器操作
    if (e.ctrlKey || e.metaKey) return false;

    const area = getVideoArea();
    if (!area || !area.contains(e.target)) return false;

    // 排除底部控制栏、顶部栏、弹幕输入栏、弹窗菜单、片尾推荐面板等交互控件
    if (
      e.target.closest(
        '.bpx-player-control-wrap, .bpx-player-top-wrap, .bpx-player-sending-bar, ' +
          '.bpx-player-dialog-wrap, .bpx-player-contextmenu, .bpx-player-ending-wrap, ' +
          '.bpx-player-Popup, input, textarea, [contenteditable="true"]'
      )
    ) {
      return false;
    }

    // 防止用户正在空白处滚网页看评论时，右下角迷你小窗突然弹出撞到静止光标导致误触
    const container = document.querySelector('.bpx-player-container');
    if (container && container.getAttribute('data-screen') === 'mini') {
      if (performance.now() - lastOutsideWheelAt < 350) {
        return false;
      }
    }

    const rect = area.getBoundingClientRect();
    if (rect.width < 120 || rect.height < 80) return false;
    if (
      e.clientX < rect.left ||
      e.clientX > rect.right ||
      e.clientY < rect.top ||
      e.clientY > rect.bottom
    ) {
      return false;
    }

    // 若用户关闭了某一方向或分区的手势，在新手势起手时放行，避免无响应地卡住页面滚动
    const now = performance.now();
    const isFreshSession = !gesture.active || now - gesture.lastEventAt > GESTURE_IDLE_MS;
    if (isFreshSession) {
      const absX = Math.abs(e.deltaX);
      const absY = Math.abs(e.deltaY);
      if (absX > absY * 1.15 && !config.enableSeek) {
        return false;
      }
      if (absY >= absX && absY > 0) {
        const isLeft = e.clientX - rect.left < rect.width / 2;
        const verticalIsSpeed = config.swapZones ? !isLeft : isLeft;
        if (verticalIsSpeed && !config.enableSpeed) return false;
        if (!verticalIsSpeed && !config.enableVolume) return false;
      }
    }

    return true;
  }

  function resetGestureSession() {
    commitPendingSeek();
    gesture.active = false;
    gesture.axis = null;
    gesture.zone = null;
    gesture.initX = 0;
    gesture.initY = 0;
    gesture.accRatePx = 0;
    gesture.accVolPx = 0;
    gesture.prevPrimarySigned = 0;
    gesture.prevAbsPrimary = 0;
    gesture.streakStartAbs = 0;
    gesture.decayStreak = 0;
    gesture.isMomentum = false;
  }

  function onDocumentWheel(e) {
    if (!shouldInterceptWheel(e)) {
      lastOutsideWheelAt = performance.now();
      return;
    }

    // 第一时间拦截默认行为与冒泡：
    // 1. 阻止 macOS 浏览器双指横滑触发网页后退/前进
    // 2. 阻止普通小窗下滚动画布时页面跟着上下跳动
    // 3. 阻止 B站原生全屏滚轮调音量与左半屏调倍速同时触发
    e.preventDefault();
    e.stopPropagation();
    e.stopImmediatePropagation();

    const now = performance.now();
    const dt = now - gesture.lastEventAt;
    gesture.lastEventAt = now;

    if (!gesture.active || dt > GESTURE_IDLE_MS) {
      resetGestureSession();
      gesture.active = true;
    }

    const scale = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 100 : 1;
    const rawDx = e.deltaX * scale;
    const rawDy = e.deltaY * scale;
    const dx = clamp(rawDx, -MAX_FRAME_DELTA, MAX_FRAME_DELTA);
    const dy = clamp(rawDy, -MAX_FRAME_DELTA, MAX_FRAME_DELTA);

    // 起手方向与左右分区锁定
    if (!gesture.axis) {
      gesture.initX += dx;
      gesture.initY += dy;
      if (Math.hypot(gesture.initX, gesture.initY) < AXIS_LOCK_DEADZONE) {
        return;
      }
      if (Math.abs(gesture.initX) > Math.abs(gesture.initY) * 1.15) {
        gesture.axis = 'x';
        const media = getMediaElement();
        gesture.seekBaseTime = media ? media.currentTime || 0 : 0;
        gesture.seekOffsetSec = 0;
      } else {
        gesture.axis = 'y';
        const rect = getVideoArea().getBoundingClientRect();
        gesture.zone = e.clientX - rect.left < rect.width / 2 ? 'left' : 'right';
      }
    }

    const primarySigned = gesture.axis === 'x' ? rawDx : rawDy;
    const absPrimary = Math.abs(primarySigned);
    if (absPrimary === 0) return;

    // 反向拨动时立即退出惯性态，保证随时反向微调零延迟
    if (gesture.prevPrimarySigned !== 0 && primarySigned * gesture.prevPrimarySigned < 0) {
      gesture.isMomentum = false;
      gesture.decayStreak = 0;
      gesture.streakStartAbs = 0;
    }

    // 识别 macOS 触控板快速划动松手后的严格指数衰减惯性尾巴（Momentum Phase）：
    // 匀速滑动（ratio ≈ 1.0）或慢速微调绝不误判，仅在高速划动后连续严格按摩擦系数衰减时截断惯性
    if (config.enableMomentumFilter && gesture.prevAbsPrimary > 0 && dt <= 38) {
      const ratio = absPrimary / gesture.prevAbsPrimary;
      if (absPrimary > gesture.prevAbsPrimary * 1.12 + 1.2) {
        if (gesture.isMomentum && gesture.axis === 'x') {
          commitPendingSeek();
          const media = getMediaElement();
          gesture.seekBaseTime = media ? media.currentTime || 0 : 0;
          gesture.seekOffsetSec = 0;
        }
        gesture.isMomentum = false;
        gesture.decayStreak = 0;
        gesture.streakStartAbs = 0;
      } else if (ratio >= 0.80 && ratio <= 0.985) {
        if (gesture.decayStreak === 0) {
          gesture.streakStartAbs = gesture.prevAbsPrimary;
        }
        gesture.decayStreak += 1;
        if (
          gesture.decayStreak >= 6 &&
          gesture.streakStartAbs >= 12 &&
          absPrimary <= gesture.streakStartAbs * 0.74
        ) {
          gesture.isMomentum = true;
          if (gesture.axis === 'x') {
            commitPendingSeek();
          }
        }
      } else if (ratio > 0.995 || ratio < 0.72) {
        gesture.decayStreak = 0;
        gesture.streakStartAbs = 0;
      }
    }
    gesture.prevPrimarySigned = primarySigned;
    gesture.prevAbsPrimary = absPrimary;

    if (config.enableMomentumFilter && gesture.isMomentum) {
      return;
    }

    if (gesture.axis === 'x') {
      if (config.enableSeek) handleHorizontalSeek(dx);
    } else {
      const isLeft = gesture.zone === 'left';
      const useSpeed = config.swapZones ? !isLeft : isLeft;
      if (useSpeed) {
        if (config.enableSpeed) handleVerticalSpeed(dy);
      } else {
        if (config.enableVolume) handleVerticalVolume(dy);
      }
    }
  }

  // ==================== 原生倍速按钮单击重置 1.0x 与原生菜单联动 ====================
  function onDocumentClick(e) {
    if (e.target.closest('.bili-mac-tp-modal-backdrop')) return;

    // 1. 点击原生倍速菜单项（如 2.0x / 1.5x / 1.25x）时同步记忆到当前 UP主
    const menuItem = e.target.closest('.bpx-player-ctrl-playbackrate-menu-item');
    if (menuItem) {
      const val = parseFloat(menuItem.getAttribute('data-value'));
      if (Number.isFinite(val)) {
        currentTargetRate = roundRate(val);
        userModifiedDuringResolve = true;
        if (currentUpKey) {
          saveRateForUp(currentUpKey, currentTargetRate, currentUpName);
        }
        setTimeout(() => {
          applyRateToMedia(currentTargetRate);
        }, 20);
      }
      return;
    }

    // 2. 单击底部「倍速」按钮文字区域（非弹出菜单）一键恢复 1.0x
    const rateBtn = e.target.closest('.bpx-player-ctrl-playbackrate');
    if (rateBtn && !e.target.closest('.bpx-player-ctrl-playbackrate-menu')) {
      e.stopPropagation();
      setPlaybackRate(1.0, {
        persist: true,
        hud: true,
      });
    }
  }

  // ==================== 兼容 B站原生长按 → 键临时三倍速 ====================
  function bindRightArrowCompat() {
    window.addEventListener(
      'keydown',
      (e) => {
        if (settingsModalBackdrop) {
          if (e.key === 'Escape') {
            e.preventDefault();
            e.stopPropagation();
            closeSettingsModal();
          }
          return;
        }
        if (e.key === 'ArrowRight' || e.code === 'ArrowRight') {
          isRightArrowHeld = true;
        } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
          // 用户按键盘 ↑/↓ 时让位给 B站原生中央音量提示，避免双框重叠
          hideHudImmediate();
        }
      },
      true
    );

    const releaseRightArrow = () => {
      if (!isRightArrowHeld) return;
      isRightArrowHeld = false;
      // 松开 → 后 B站常会把倍速重置为 1.0x，延迟自动恢复当前设定的倍速
      setTimeout(() => applyRateToMedia(currentTargetRate), 30);
      setTimeout(() => applyRateToMedia(currentTargetRate), 140);
    };

    window.addEventListener(
      'keyup',
      (e) => {
        if (e.key === 'ArrowRight' || e.code === 'ArrowRight') {
          releaseRightArrow();
        }
      },
      true
    );
    window.addEventListener('blur', releaseRightArrow);
  }

  // ==================== SPA 路由与播放器生命周期监听 ====================
  function hookHistoryNavigation() {
    const notifyRoute = () => {
      setTimeout(refreshCurrentVideoContext, 30);
    };

    const targetHistory = pageWin.history || history;
    const origPushState = targetHistory.pushState;
    const origReplaceState = targetHistory.replaceState;
    if (typeof origPushState === 'function') {
      targetHistory.pushState = function (...args) {
        const ret = origPushState.apply(this, args);
        notifyRoute();
        return ret;
      };
    }
    if (typeof origReplaceState === 'function') {
      targetHistory.replaceState = function (...args) {
        const ret = origReplaceState.apply(this, args);
        notifyRoute();
        return ret;
      };
    }
    pageWin.addEventListener('popstate', notifyRoute);
  }

  // ==================== B站浅色卡片风页面内设置弹窗 ====================
  let settingsModalBackdrop = null;
  let activeSettingsTab = 'general'; // 'general' | 'memory'
  let clearAllConfirmTimer = null;
  let clearAllArmed = false;

  function closeSettingsModal() {
    if (clearAllConfirmTimer) {
      clearTimeout(clearAllConfirmTimer);
      clearAllConfirmTimer = null;
    }
    clearAllArmed = false;
    if (settingsModalBackdrop && settingsModalBackdrop.parentNode) {
      settingsModalBackdrop.parentNode.removeChild(settingsModalBackdrop);
    }
    settingsModalBackdrop = null;
  }

  function getSortedUpEntries() {
    const map = getUpRateMap();
    const list = [];
    for (const [key, raw] of Object.entries(map)) {
      const parsed = parseRateEntry(raw);
      if (!parsed) continue;
      list.push({
        key,
        rate: roundRate(parsed.rate),
        name: parsed.name,
        updatedAt: parsed.updatedAt,
        isCurrent: key === currentUpKey,
      });
    }
    list.sort((a, b) => {
      if (a.isCurrent !== b.isCurrent) return a.isCurrent ? -1 : 1;
      if (a.updatedAt !== b.updatedAt) return b.updatedAt - a.updatedAt;
      return a.key.localeCompare(b.key);
    });
    return list;
  }

  function renderSettingsModalContent() {
    if (!settingsModalBackdrop) return;
    const entries = getSortedUpEntries();
    const isNaturalOn = config.invertY && config.invertX;
    const isNaturalOff = !config.invertY && !config.invertX;

    const generalHtml = `
      <div class="bili-mac-tp-group">
        <div class="bili-mac-tp-group-title">滚动方向与分区</div>
        <div class="bili-mac-tp-row">
          <div class="bili-mac-tp-label-col">
            <span class="bili-mac-tp-label">自然滚动适配</span>
            ${!isNaturalOn && !isNaturalOff ? '<span class="bili-mac-tp-up-tag">自定义</span>' : ''}
          </div>
          <div class="bili-mac-tp-seg">
            <button type="button" class="bili-mac-tp-seg-btn ${isNaturalOn ? 'is-active' : ''}" data-action="natural" data-val="on">开启 (macOS 默认)</button>
            <button type="button" class="bili-mac-tp-seg-btn ${isNaturalOff ? 'is-active' : ''}" data-action="natural" data-val="off">关闭</button>
          </div>
        </div>
        <div class="bili-mac-tp-pill-row">
          <button type="button" class="bili-mac-tp-axis-btn" data-action="toggle-axis" data-axis="invertY">
            <span>上下（倍速/音量）</span>
            <span class="bili-mac-tp-axis-val">${config.invertY ? '自然' : '反向'}</span>
          </button>
          <button type="button" class="bili-mac-tp-axis-btn" data-action="toggle-axis" data-axis="invertX">
            <span>左右（视频进度）</span>
            <span class="bili-mac-tp-axis-val">${config.invertX ? '自然' : '反向'}</span>
          </button>
        </div>
        <div class="bili-mac-tp-row">
          <span class="bili-mac-tp-label">上下手势分区</span>
          <div class="bili-mac-tp-seg">
            <button type="button" class="bili-mac-tp-seg-btn ${!config.swapZones ? 'is-active' : ''}" data-action="swapZones" data-val="false">左倍速 / 右音量</button>
            <button type="button" class="bili-mac-tp-seg-btn ${config.swapZones ? 'is-active' : ''}" data-action="swapZones" data-val="true">左音量 / 右倍速</button>
          </div>
        </div>
      </div>

      <div class="bili-mac-tp-group">
        <div class="bili-mac-tp-group-title">倍速与记忆</div>
        <div class="bili-mac-tp-inline-pair">
          <div class="bili-mac-tp-inline-item">
            <span class="bili-mac-tp-label">调节步进</span>
            <div class="bili-mac-tp-seg">
              <button type="button" class="bili-mac-tp-seg-btn ${config.rateStep === 0.1 ? 'is-active' : ''}" data-action="rateStep" data-val="0.1">0.1x</button>
              <button type="button" class="bili-mac-tp-seg-btn ${config.rateStep === 0.25 ? 'is-active' : ''}" data-action="rateStep" data-val="0.25">0.25x</button>
            </div>
          </div>
          <div class="bili-mac-tp-inline-item">
            <span class="bili-mac-tp-label">最高倍速</span>
            <div class="bili-mac-tp-seg">
              <button type="button" class="bili-mac-tp-seg-btn ${config.rateMax === 2.0 ? 'is-active' : ''}" data-action="rateMax" data-val="2">2.0x</button>
              <button type="button" class="bili-mac-tp-seg-btn ${config.rateMax === 3.0 ? 'is-active' : ''}" data-action="rateMax" data-val="3">3.0x</button>
              <button type="button" class="bili-mac-tp-seg-btn ${config.rateMax === 4.0 ? 'is-active' : ''}" data-action="rateMax" data-val="4">4.0x</button>
            </div>
          </div>
        </div>
        <div class="bili-mac-tp-row">
          <div class="bili-mac-tp-label-col">
            <span class="bili-mac-tp-label">按 UP主自动记忆倍速</span>
            <span class="bili-mac-tp-hint">切回同一 UP主自动套用</span>
          </div>
          <button type="button" class="bili-mac-tp-switch ${config.rememberUpRate ? 'is-on' : ''}" data-action="toggle-bool" data-key="rememberUpRate" aria-label="按 UP主自动记忆倍速"></button>
        </div>
      </div>

      <div class="bili-mac-tp-group">
        <div class="bili-mac-tp-group-title">手势灵敏度（越大越灵敏）</div>
        <div class="bili-mac-tp-slider-row">
          <span class="bili-mac-tp-slider-name">进度横滑</span>
          <input class="bili-mac-tp-slider" type="range" min="0.5" max="2.0" step="0.1" value="${config.seekSensitivity.toFixed(1)}" data-slider="seekSensitivity" />
          <span class="bili-mac-tp-slider-val" data-slider-val="seekSensitivity">${config.seekSensitivity.toFixed(1)}x</span>
        </div>
        <div class="bili-mac-tp-slider-row">
          <span class="bili-mac-tp-slider-name">倍速竖滑</span>
          <input class="bili-mac-tp-slider" type="range" min="0.5" max="2.0" step="0.1" value="${config.rateSensitivity.toFixed(1)}" data-slider="rateSensitivity" />
          <span class="bili-mac-tp-slider-val" data-slider-val="rateSensitivity">${config.rateSensitivity.toFixed(1)}x</span>
        </div>
        <div class="bili-mac-tp-slider-row">
          <span class="bili-mac-tp-slider-name">音量竖滑</span>
          <input class="bili-mac-tp-slider" type="range" min="0.5" max="2.0" step="0.1" value="${config.volSensitivity.toFixed(1)}" data-slider="volSensitivity" />
          <span class="bili-mac-tp-slider-val" data-slider-val="volSensitivity">${config.volSensitivity.toFixed(1)}x</span>
        </div>
      </div>

      <div class="bili-mac-tp-group">
        <div class="bili-mac-tp-group-title">功能开关</div>
        <div class="bili-mac-tp-toggle-grid">
          <div class="bili-mac-tp-toggle-cell">
            <span>横滑调进度</span>
            <button type="button" class="bili-mac-tp-switch ${config.enableSeek ? 'is-on' : ''}" data-action="toggle-bool" data-key="enableSeek" aria-label="横滑调进度"></button>
          </div>
          <div class="bili-mac-tp-toggle-cell">
            <span>竖滑调倍速</span>
            <button type="button" class="bili-mac-tp-switch ${config.enableSpeed ? 'is-on' : ''}" data-action="toggle-bool" data-key="enableSpeed" aria-label="竖滑调倍速"></button>
          </div>
          <div class="bili-mac-tp-toggle-cell">
            <span>竖滑调音量</span>
            <button type="button" class="bili-mac-tp-switch ${config.enableVolume ? 'is-on' : ''}" data-action="toggle-bool" data-key="enableVolume" aria-label="竖滑调音量"></button>
          </div>
          <div class="bili-mac-tp-toggle-cell">
            <span>惯性尾巴过滤</span>
            <button type="button" class="bili-mac-tp-switch ${config.enableMomentumFilter ? 'is-on' : ''}" data-action="toggle-bool" data-key="enableMomentumFilter" aria-label="惯性尾巴过滤"></button>
          </div>
        </div>
      </div>
    `;

    const speedSideText = config.swapZones ? '右半侧' : '左半侧';
    const memoryHtml = entries.length === 0
      ? `
        <div class="bili-mac-tp-empty">
          <div class="bili-mac-tp-empty-title">暂无已记忆的 UP主倍速</div>
          <div class="bili-mac-tp-empty-desc">在视频画面${speedSideText}双指上下滑调节倍速后，会自动记录在这里</div>
        </div>
      `
      : `
        <div class="bili-mac-tp-up-bar">
          <span class="bili-mac-tp-up-summary">共记忆 ${entries.length} 位 UP主 / 系列</span>
          <button type="button" class="bili-mac-tp-danger-link ${clearAllArmed ? 'is-confirm' : ''}" data-action="clear-all">
            ${clearAllArmed ? '再点一次确认清空' : '清空全部'}
          </button>
        </div>
        <div class="bili-mac-tp-up-list">
          ${entries
            .map((item) => {
              const isBangumi = item.key.startsWith('bangumi:');
              const displayName = item.name || (isBangumi ? item.key.replace('bangumi:', '番剧 ') : `UID ${item.key}`);
              const subLabel = isBangumi ? '番剧系列' : `UID ${item.key}`;
              const nameEl = isBangumi
                ? `<span class="bili-mac-tp-up-name">${escapeHtml(displayName)}</span>`
                : `<a class="bili-mac-tp-up-name" href="https://space.bilibili.com/${encodeURIComponent(item.key)}" target="_blank" rel="noopener noreferrer">${escapeHtml(displayName)}</a>`;
              return `
                <div class="bili-mac-tp-up-item ${item.isCurrent ? 'is-current' : ''}">
                  <div class="bili-mac-tp-up-meta">
                    <div class="bili-mac-tp-up-name-row">
                      ${nameEl}
                      ${item.isCurrent ? '<span class="bili-mac-tp-up-tag">当前</span>' : ''}
                    </div>
                    <span class="bili-mac-tp-up-uid">${escapeHtml(subLabel)}</span>
                  </div>
                  <div class="bili-mac-tp-up-actions">
                    <span class="bili-mac-tp-rate-pill">${formatRate(item.rate)}x</span>
                    <button type="button" class="bili-mac-tp-del-btn" data-action="delete-up" data-up-key="${escapeHtml(item.key)}">移除</button>
                  </div>
                </div>
              `;
            })
            .join('')}
        </div>
      `;

    settingsModalBackdrop.innerHTML = `
      <div class="bili-mac-tp-modal" role="dialog" aria-modal="true" aria-label="触控板手势设置">
        <div class="bili-mac-tp-modal-header">
          <div class="bili-mac-tp-modal-title">触控板手势设置</div>
          <button type="button" class="bili-mac-tp-modal-close" data-action="close" aria-label="关闭">&times;</button>
        </div>
        <div class="bili-mac-tp-tabs">
          <button type="button" class="bili-mac-tp-tab ${activeSettingsTab === 'general' ? 'is-active' : ''}" data-tab="general">手势与参数</button>
          <button type="button" class="bili-mac-tp-tab ${activeSettingsTab === 'memory' ? 'is-active' : ''}" data-tab="memory">
            <span>UP主记忆</span>
            <span class="bili-mac-tp-tab-badge">${entries.length}</span>
          </button>
        </div>
        <div class="bili-mac-tp-modal-body">
          ${activeSettingsTab === 'general' ? generalHtml : memoryHtml}
        </div>
        <div class="bili-mac-tp-modal-footer">
          <span class="bili-mac-tp-footer-tip">所有修改即时生效</span>
          <div class="bili-mac-tp-footer-btns">
            ${activeSettingsTab === 'general' ? '<button type="button" class="bili-mac-tp-btn" data-action="reset-defaults">恢复默认</button>' : ''}
            <button type="button" class="bili-mac-tp-btn bili-mac-tp-btn-primary" data-action="close">完成</button>
          </div>
        </div>
      </div>
    `;
  }

  function handleSettingsModalClick(e) {
    if (e.target === settingsModalBackdrop) {
      closeSettingsModal();
      return;
    }

    const tabBtn = e.target.closest('[data-tab]');
    if (tabBtn) {
      const nextTab = tabBtn.getAttribute('data-tab');
      if (nextTab === 'general' || nextTab === 'memory') {
        activeSettingsTab = nextTab;
        clearAllArmed = false;
        renderSettingsModalContent();
      }
      return;
    }

    const actionEl = e.target.closest('[data-action]');
    if (!actionEl) return;
    const action = actionEl.getAttribute('data-action');

    if (action === 'close') {
      closeSettingsModal();
      return;
    }

    if (action === 'natural') {
      const on = actionEl.getAttribute('data-val') === 'on';
      config.invertY = on;
      config.invertX = on;
      saveConfig();
      renderSettingsModalContent();
      return;
    }

    if (action === 'toggle-axis') {
      const axis = actionEl.getAttribute('data-axis');
      if (axis === 'invertY' || axis === 'invertX') {
        config[axis] = !config[axis];
        saveConfig();
        renderSettingsModalContent();
      }
      return;
    }

    if (action === 'swapZones') {
      config.swapZones = actionEl.getAttribute('data-val') === 'true';
      saveConfig();
      renderSettingsModalContent();
      return;
    }

    if (action === 'rateStep') {
      config.rateStep = Number(actionEl.getAttribute('data-val')) === 0.25 ? 0.25 : 0.1;
      saveConfig();
      renderSettingsModalContent();
      return;
    }

    if (action === 'rateMax') {
      const nextMax = Number(actionEl.getAttribute('data-val'));
      if (nextMax === 2 || nextMax === 3 || nextMax === 4) {
        config.rateMax = nextMax;
        saveConfig();
        if (currentTargetRate > config.rateMax) {
          setPlaybackRate(config.rateMax, { persist: true, hud: false });
        }
        renderSettingsModalContent();
      }
      return;
    }

    if (action === 'toggle-bool') {
      const key = actionEl.getAttribute('data-key');
      if (key && Object.prototype.hasOwnProperty.call(DEFAULT_CONFIG, key) && typeof DEFAULT_CONFIG[key] === 'boolean') {
        config[key] = !config[key];
        saveConfig();
        renderSettingsModalContent();
      }
      return;
    }

    if (action === 'reset-defaults') {
      config = sanitizeConfig(DEFAULT_CONFIG);
      saveConfig();
      renderSettingsModalContent();
      return;
    }

    if (action === 'delete-up') {
      const key = actionEl.getAttribute('data-up-key');
      if (key) {
        const map = getUpRateMap();
        if (Object.prototype.hasOwnProperty.call(map, key)) {
          delete map[key];
          saveUpRateMap(map);
        }
        if (key === currentUpKey) {
          setPlaybackRate(1.0, { persist: false, hud: false });
        }
        renderSettingsModalContent();
      }
      return;
    }

    if (action === 'clear-all') {
      if (!clearAllArmed) {
        clearAllArmed = true;
        if (clearAllConfirmTimer) clearTimeout(clearAllConfirmTimer);
        clearAllConfirmTimer = setTimeout(() => {
          clearAllArmed = false;
          renderSettingsModalContent();
        }, 3000);
        renderSettingsModalContent();
        return;
      }
      clearAllArmed = false;
      if (clearAllConfirmTimer) {
        clearTimeout(clearAllConfirmTimer);
        clearAllConfirmTimer = null;
      }
      saveUpRateMap({});
      setPlaybackRate(1.0, { persist: false, hud: false });
      renderSettingsModalContent();
    }
  }

  function handleSettingsModalInput(e) {
    const slider = e.target.closest('[data-slider]');
    if (!slider) return;
    const key = slider.getAttribute('data-slider');
    if (key === 'seekSensitivity' || key === 'rateSensitivity' || key === 'volSensitivity') {
      const val = Math.round(clamp(Number(slider.value) || 1.0, 0.5, 2.0) * 10) / 10;
      config[key] = val;
      saveConfig();
      const valEl = settingsModalBackdrop && settingsModalBackdrop.querySelector(`[data-slider-val="${key}"]`);
      if (valEl) valEl.textContent = `${val.toFixed(1)}x`;
    }
  }

  function openSettingsModal(initialTab) {
    if (initialTab === 'general' || initialTab === 'memory') {
      activeSettingsTab = initialTab;
    }
    injectStyles();
    if (!settingsModalBackdrop) {
      settingsModalBackdrop = document.createElement('div');
      settingsModalBackdrop.className = 'bili-mac-tp-modal-backdrop';
      settingsModalBackdrop.addEventListener('click', handleSettingsModalClick);
      settingsModalBackdrop.addEventListener('input', handleSettingsModalInput);
      const mountRoot = document.fullscreenElement || document.body;
      mountRoot.appendChild(settingsModalBackdrop);
    }
    renderSettingsModalContent();
  }

  function registerTampermonkeyMenu() {
    if (typeof GM_registerMenuCommand !== 'function') return;
    GM_registerMenuCommand('⚙️ 参数与手势设置', () => openSettingsModal('general'));
  }

  // ==================== 启动入口 ====================
  function init() {
    injectStyles();
    registerTampermonkeyMenu();
    bindRightArrowCompat();
    hookHistoryNavigation();

    // 捕获阶段接管 wheel 与 click，确保先于 B站播放器内部监听处理
    document.addEventListener('wheel', onDocumentWheel, { capture: true, passive: false });
    document.addEventListener('click', onDocumentClick, { capture: true });

    refreshCurrentVideoContext();

    // 周期巡检兜底：等待异步挂载播放器 DOM、检测播放器重建或 SPA 切视频
    setInterval(() => {
      refreshCurrentVideoContext();
      const media = getMediaElement();
      if (media) {
        bindMediaEvents(media);
        if (!isApplyingRate && !isRightArrowHeld && Math.abs(media.playbackRate - currentTargetRate) > 0.01) {
          applyRateToMedia(currentTargetRate);
        } else {
          syncNativeRateUI(currentTargetRate);
        }
      }
    }, 800);
  }

  init();
})();
