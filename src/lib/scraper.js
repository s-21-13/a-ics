// 基础爬虫类 — 缓存、容错、未来窗口过滤
import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'fs';
import { dirname } from 'path';
import { log } from './logger.js';

const DAY_MS = 86_400_000;
const DEFAULT_TOLERANCE_MS = DAY_MS;

function envDays(name, fallback) {
  const value = Number(process.env[name] ?? fallback);
  return Number.isFinite(value) && value > 0 ? value : fallback;
}

/** 前瞻天数，可用 A_ICS_LOOKAHEAD_DAYS 调整 */
export const LOOKAHEAD_DAYS = envDays('A_ICS_LOOKAHEAD_DAYS', 30);
const DEFAULT_MAX_CACHE_AGE_DAYS = envDays('A_ICS_MAX_CACHE_AGE_DAYS', 7);

function toMillis(value, isSeconds = false) {
  if (value == null) return NaN;
  if (typeof value === 'number') {
    return isSeconds && value > 0 && value < 1e11 ? value * 1000 : value;
  }
  if (value instanceof Date) return value.getTime();
  return new Date(value).getTime();
}

/** 事件开始时间（ms）；startTimestamp 是秒 */
export function eventStartMs(ev) {
  return Number.isFinite(ev?.startTimestamp)
    ? toMillis(ev.startTimestamp, true)
    : toMillis(ev?.startDate);
}

/** 事件结束时间（ms），缺失时回退到开始时间 */
export function eventEndMs(ev) {
  if (Number.isFinite(ev?.endTimestamp)) return toMillis(ev.endTimestamp, true);
  const end = toMillis(ev?.endDate);
  return Number.isFinite(end) ? end : eventStartMs(ev);
}

/** 双方对阵均未确定（TBD/待定）的占位比赛；单方未定仍保留 */
export function hasUndecidedMatchup(ev) {
  if (!ev || !('team1' in ev) || !('team2' in ev)) return false;
  const isTBD = value => /^(TBD|待定|to be determined)$/i.test(String(value ?? '').trim());
  return isTBD(ev.team1) && isTBD(ev.team2);
}

/**
 * 是否属于“未来赛事日历”：结束时间不早于 now - 容忍窗口，且开始时间不晚于 now + 前瞻天数。
 * 跨天赛事按结束时间判断，未开始状态不再是唯一依据。
 */
export function isUpcoming(ev, options = {}) {
  const {
    now = Date.now(),
    toleranceMs = DEFAULT_TOLERANCE_MS,
    lookaheadDays = LOOKAHEAD_DAYS,
    hideUndecided = true,
  } = options;
  if (hideUndecided && hasUndecidedMatchup(ev)) return false;
  const start = eventStartMs(ev);
  if (!Number.isFinite(start)) return false;
  return eventEndMs(ev) >= now - toleranceMs && start <= now + lookaheadDays * DAY_MS;
}

export function filterUpcoming(events, options) {
  return (events || []).filter(ev => isUpcoming(ev, options));
}

/** ESPN 只接受 YYYYMM / YYYYMMDD，生成从当月开始的连续月份 */
export function upcomingMonths(count = 3, now = new Date()) {
  const months = [];
  for (let i = 0; i < count; i++) {
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + i, 1));
    months.push(`${d.getUTCFullYear()}${String(d.getUTCMonth() + 1).padStart(2, '0')}`);
  }
  return months;
}

export class BaseScraper {
  /**
   * @param {string} name     赛事名称 (wrc/f1/csgo/dota2)
   * @param {string} outDir   输出目录
   */
  constructor(name, outDir) {
    this.name = name;
    this.outDir = outDir;
    this.cacheFile = `${outDir}/${name}.json`;
    this.maxCacheAgeMs = DEFAULT_MAX_CACHE_AGE_DAYS * DAY_MS;
  }

  /** 子类必须实现：返回 { events, metadata } */
  async scrape() {
    throw new Error('Not implemented');
  }

  /** 读取上次成功抓取的数据；超过过期上限或缺少时间戳时视为不可用 */
  loadCache() {
    try {
      if (existsSync(this.cacheFile)) {
        const data = JSON.parse(readFileSync(this.cacheFile, 'utf-8'));
        if (data.events && data.events.length) {
          const scrapedAt = Date.parse(data?.metadata?.scrapedAt);
          if (!Number.isFinite(scrapedAt) || Date.now() - scrapedAt > this.maxCacheAgeMs) {
            log('warn', `[${this.name.toUpperCase()}] 缓存已过期或无时间戳，不降级使用`);
            return null;
          }
          return data;
        }
      }
    } catch (_) { /* ignore */ }
    return null;
  }

  /** 保存抓取结果到本地缓存，统一写入抓取时间 */
  saveCache(data) {
    try {
      mkdirSync(dirname(this.cacheFile), { recursive: true });
      const stamped = {
        ...data,
        metadata: { ...(data.metadata || {}), scrapedAt: new Date().toISOString() },
      };
      writeFileSync(this.cacheFile, JSON.stringify(stamped, null, 2), 'utf-8');
    } catch (e) {
      log('warn', `缓存写入失败 [${this.name}]: ${e.message}`);
    }
  }

  /** 主流程：抓取 or 在过期上限内降级缓存 */
  async run() {
    log('info', `[${this.name.toUpperCase()}] 开始抓取...`);
    try {
      const data = await this.scrape();
      if (data && data.events && data.events.length > 0) {
        this.saveCache(data);
        log('ok', `[${this.name.toUpperCase()}] 成功获取 ${data.events.length} 条`);
        return { ...data, fromCache: false };
      }
      log('warn', `[${this.name.toUpperCase()}] 抓取结果为空，尝试使用缓存`);
    } catch (err) {
      log('error', `[${this.name.toUpperCase()}] 抓取失败: ${err.message}`);
    }

    const cached = this.loadCache();
    if (cached) {
      log('warn', `[${this.name.toUpperCase()}] 降级使用缓存数据 (${cached.events.length} 条)`);
      return { ...cached, fromCache: true, stale: true };
    }

    log('error', `[${this.name.toUpperCase()}] 无可用数据（抓取失败且无有效缓存）`);
    return { events: [], fromCache: false, failed: true };
  }
}

export default { BaseScraper, filterUpcoming, isUpcoming, hasUndecidedMatchup, upcomingMonths, LOOKAHEAD_DAYS };
