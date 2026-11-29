// ICS 日历生成 — 基于 ics 库封装
import { createEvents } from 'ics';
import { createHash } from 'crypto';
import { writeFileSync, mkdirSync } from 'fs';
import { dirname } from 'path';

/**
 * 生成并保存 ICS 文件
 * 无事件时写入空日历，避免旧文件里已过期的事件被继续订阅
 * @param {{ title: string, events: Array<ICSInputEvent>, outPath: string }} param
 */
export function generateICS({ title, events, outPath }) {
  const { error, value } = createEvents(events);
  if (error) {
    console.error(`  ICS 生成失败 [${title}]:`, error);
    return;
  }

  mkdirSync(dirname(outPath), { recursive: true });
  writeFileSync(outPath, value, 'utf-8');
  console.log(`  已生成 ${outPath} (${events.length} 个事件)`);
}

/**
 * 将 Date 对象转为 ICS 日期数组 [yyyy, mm, dd, hh, mm]
 */
export function toDateArray(d) {
  return [d.getFullYear(), d.getMonth() + 1, d.getDate(), d.getHours(), d.getMinutes()];
}

/**
 * 生成稳定 UID：同一个事件在任何一次刷新中得到相同 UID。
 * 早期版本拼接 Date.now()，会导致下游按 UID 去重时反复新增事件。
 */
export function uid(str) {
  const digest = createHash('sha1').update(str).digest('hex').slice(0, 12);
  const base = str.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 40);
  return `${base}_${digest}@a-ics`;
}

export default { generateICS, toDateArray, uid };
