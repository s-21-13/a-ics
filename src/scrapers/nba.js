// NBA — ESPN API（按月抓取，ESPN 只接受 YYYYMM / YYYYMMDD）
import { fetchJSON } from '../lib/fetch.js';
import { BaseScraper, filterUpcoming, upcomingMonths } from '../lib/scraper.js';
import { generateICS, toDateArray, uid } from '../lib/ics.js';

const API = 'https://site.web.api.espn.com/apis/site/v2/sports/basketball/nba/scoreboard';

export class NBAScraper extends BaseScraper {
  constructor() { super('nba', './release/nba'); }

  async scrape() {
    const events = [];
    const seen = new Set();
    for (const month of upcomingMonths(4)) {
      try {
        const data = await fetchJSON(`${API}?limit=300&dates=${month}`, {}, { retries: 1, timeout: 15_000 });
        for (const ev of (data?.events || [])) {
          if (ev.id && seen.has(ev.id)) continue;
          const parsed = this.parseEvent(ev);
          if (parsed) {
            events.push(parsed);
            if (ev.id) seen.add(ev.id);
          }
        }
      } catch (err) {
        console.error(`  NBA ${month} 抓取失败: ${err.message}`);
      }
    }
    events.sort((a, b) => a.startTimestamp - b.startTimestamp);
    return { events, metadata: { source: 'ESPN API', scrapedAt: new Date().toISOString() } };
  }

  parseEvent(ev) {
    try {
      const startDate = new Date(ev.date);
      if (isNaN(startDate.getTime())) return null;
      const comp = ev.competitions?.[0];
      if (!comp) return null;
      const teams = comp.competitors || [];
      const home = teams.find(t => t.homeAway === 'home')?.team?.displayName || '待定';
      const away = teams.find(t => t.homeAway === 'away')?.team?.displayName || '待定';
      const venue = comp.venue?.fullName || '';
      const status = ev.status?.type?.name || '';
      const statusCN = status === 'STATUS_SCHEDULED' ? '未开始'
        : status === 'STATUS_IN_PROGRESS' ? '进行中'
        : status === 'STATUS_FINAL' ? '已结束' : '未开始';
      const endDate = new Date(startDate.getTime() + 2.5 * 60 * 60 * 1000);
      const title = `🏀 ${away} @ ${home}`;
      const scores = teams.map(t => t.score?.displayValue || '0').join('-');
      return {
        id: ev.id || `nba_${startDate.getTime()}`,
        startTimestamp: startDate.getTime() / 1000, endDate,
        startDate, duration: 2.5, tournament: 'NBA', team1: home, team2: away,
        format: '', status: statusCN, statusCode: status,
        grade: '', roundName: ev.season?.type?.name || '', stageDesc: venue || '',
        score: scores, title, venue,
      };
    } catch { return null; }
  }

  generateICS(data) {
    // 按日期而非 status 过滤：STATUS_FINAL 的比赛在开赛后仍应短暂保留
    const upcoming = filterUpcoming(data.events);
    const icsEvents = upcoming.map(ev => ({
      title: ev.title,
      start: toDateArray(ev.startDate),
      end: toDateArray(ev.endDate),
      description: [`🏀 NBA`, `对阵: ${ev.team2} @ ${ev.team1}`, ev.venue ? `场馆: ${ev.venue}` : '', ev.roundName ? `阶段: ${ev.roundName}` : '', `数据来源: ESPN`].filter(Boolean).join('\n'),
      location: ev.venue || 'NBA',
      categories: ['SPORTS', 'BASKETBALL', 'NBA'],
      uid: uid(`nba_${ev.id}`), status: 'CONFIRMED',
      alarms: [{ action: 'display', trigger: { minutes: 15, before: true }, description: `NBA: ${ev.team2} @ ${ev.team1} 即将开始` }],
    }));
    generateICS({ title: 'NBA 赛事日历', events: icsEvents, outPath: `${this.outDir}/nba.ics` });
    console.log(`  跳过 ${data.events.length - upcoming.length} 场不在未来窗口内的比赛`);
  }
}
export default NBAScraper;
