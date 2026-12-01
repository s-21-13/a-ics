// CBA — 中国男子篮球职业联赛官方赛程接口
import { fetchJSON } from '../lib/fetch.js';
import { BaseScraper, filterUpcoming } from '../lib/scraper.js';
import { generateICS, toDateArray, uid } from '../lib/ics.js';

const API = 'https://portal-server.cbaleague.com/home/home_schedules';
const MS_PER_DAY = 86_400_000;

function parseStartDate(item) {
  const date = String(item?.dates || '').trim();
  const time = String(item?.time || '19:35').trim();
  const match = date.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  const clock = time.match(/^(\d{1,2}):(\d{2})$/);
  if (!match || !clock) return null;
  // 官网时间均为北京时间（UTC+8）
  return new Date(Date.UTC(+match[1], +match[2] - 1, +match[3], +clock[1] - 8, +clock[2]));
}

function stageName(item) {
  const round = Number(item?.Round);
  if (Number(item?.ScheduleTypeID) === 1 && Number.isFinite(round) && round > 0) {
    return `第 ${round} 轮`;
  }
  return String(item?.GroupName || '').trim();
}

function statusName(item) {
  const status = Number(item?.Status);
  if (status === 1) return '未开始';
  if (status === 2) return '进行中';
  if (status === 4) return '已结束';
  return '未开始';
}

export class CBAScraper extends BaseScraper {
  constructor() { super('cba', './release/cba'); }

  async scrape() {
    const response = await fetchJSON(API, {
      headers: {
        Referer: 'https://www.cbaleague.com/',
        Origin: 'https://www.cbaleague.com',
      },
    }, { retries: 2, timeout: 20_000 });

    if (response?.code !== 200 || !Array.isArray(response.data)) {
      throw new Error(`CBA 接口异常: code=${response?.code} message=${response?.message || ''}`);
    }

    const events = [];
    const seen = new Set();
    for (const item of response.data) {
      const parsed = this.parseEvent(item);
      if (!parsed || seen.has(parsed.id)) continue;
      events.push(parsed);
      seen.add(parsed.id);
    }

    if (!events.length) throw new Error('CBA 接口未返回有效赛程');
    events.sort((a, b) => a.startDate.getTime() - b.startDate.getTime());
    return { events, metadata: { source: 'CBA 官网 portal-server', scrapedAt: new Date().toISOString() } };
  }

  parseEvent(item) {
    try {
      const startDate = parseStartDate(item);
      if (!startDate || Number.isNaN(startDate.getTime())) return null;
      const home = String(item.HomeTeamName || '').trim();
      const away = String(item.VisitingTeamName || '').trim();
      if (!home || !away) return null;

      const scheduleId = String(item.ScheduleID || '');
      const id = scheduleId || `${item.dates}_${item.time}_${away}_${home}`;
      const stage = stageName(item);
      const endDate = new Date(startDate.getTime() + 2 * 60 * 60 * 1000);
      const title = `🏀 ${away} @ ${home}`;
      const status = statusName(item);

      return {
        id,
        startDate,
        endDate,
        duration: 2,
        tournament: 'CBA',
        team1: home,
        team2: away,
        format: '',
        status,
        statusCode: item.Status,
        grade: '',
        roundName: stage,
        stageDesc: stage,
        score: '',
        title,
        venue: '',
      };
    } catch {
      return null;
    }
  }

  /** 是否应写入 ICS：剔除赛前超过 180 天的比赛，避免一次产出整季 */
  isWithinWindow(event, now) {
    return event.startDate.getTime() <= now.getTime() + 180 * MS_PER_DAY;
  }

  generateICS(data, options = {}) {
    const now = options.now || new Date();
    const future = filterUpcoming(data.events, { now: now.getTime() });
    // CBA 官网一次返回完整赛季，但 ICS 只保留未来 180 天，避免不必要地膨胀
    const upcoming = future.filter(event => this.isWithinWindow(event, now));
    const icsEvents = upcoming.map(ev => ({
      title: ev.title,
      start: toDateArray(ev.startDate),
      end: toDateArray(ev.endDate),
      description: [
        '🏀 CBA 中国男子篮球职业联赛',
        `对阵: ${ev.team2} @ ${ev.team1}`,
        ev.roundName ? `阶段: ${ev.roundName}` : '',
        `状态: ${ev.status}`,
        '数据来源: CBA 官方网站',
      ].filter(Boolean).join('\n'),
      location: 'CBA',
      categories: ['SPORTS', 'BASKETBALL', 'CBA'],
      uid: uid(`cba_${ev.id}`),
      status: 'CONFIRMED',
      alarms: [{
        action: 'display',
        trigger: { minutes: 15, before: true },
        description: `CBA: ${ev.team2} @ ${ev.team1} 即将开始`,
      }],
    }));

    generateICS({ title: 'CBA 赛事日历', events: icsEvents, outPath: `${this.outDir}/cba.ics` });
    console.log(`  跳过 ${data.events.length - upcoming.length} 场不在未来窗口内的比赛`);
  }
}

export default CBAScraper;
