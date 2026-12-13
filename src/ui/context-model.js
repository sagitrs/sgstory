// Host adapters supply localized display copy from the same sources as the
// drawer. Never pass engine objects, raw event messages or untranslated keys.
const hosts = {
  index: [
    ['启程目标', '两种职业走同一条路线。', '职业示例', '按 Tab 查看职业，按 Enter 选择。'],
    ['Set out', 'Both classes follow the same route.', 'Class example', 'Tab through classes. Press Enter to choose.'],
  ],
  worlds: [
    ['旅程与目标', '查看当前任务和已知路线。', '详情与预告', '查看牌或路线，了解费用、目标和限制。'],
    ['Journey and objective', 'Review your task and known route.', 'Details and forecast', 'Inspect a card or route for costs, targets and restrictions.'],
  ],
  custom: [
    ['沙盘进度', '沙盘进度独立于故事。', '试牌详情', '查看试牌设置、遭遇或手牌。'],
    ['Sandbox progress', 'Progress is separate from Story.', 'Playtest details', 'Inspect your setup, encounter or hand.'],
  ],
  tavern: [
    ['练习桌', '查看本桌规则和收益限制。', '风险与结果', '查看已明示的风险和已揭晓的结果。'],
    ['Practice table', 'Review table rules and reward limits.', 'Risk and results', 'Review disclosed risks and revealed results.'],
  ],
  classic: [
    ['地图与目标', '查看当前楼层和已知路线。', '手牌与操作', '选择手牌查看说明。'],
    ['Map and objective', 'Review your floor and visible routes.', 'Hand and controls', 'Select a card to read its effects.'],
  ],
  kiln: [
    ['到访与目标', '查看本次到访的目标。', '行动预告', '选择行动查看预告。'],
    ['Visits and objective', 'Review the goal for this visit.', 'Action preview', 'Select an action to see its preview.'],
  ],
};

const list = value => Array.isArray(value) ? value : [value];
const text = value => typeof value === 'string' ? value.trim() : '';
const key = value => Number.isSafeInteger(value) || Boolean(text(value));
const visible = item => item?.public === true && item.hidden !== true &&
  item.revealed !== false && item.future !== true;
const lines = (items, kind) => list(items).flatMap(item =>
  visible(item) && item.kind === kind && text(item.text) ? [text(item.text)] : []);

function recent(log, runId, revision) {
  const changes = new Map();
  if (key(runId) && Number.isSafeInteger(revision)) {
    for (const entry of list(log)) {
      if (!visible(entry) || entry.kind !== 'change' || entry.runId !== runId ||
          entry.committed !== true || entry.verified !== true || !key(entry.eventId) ||
          !Number.isSafeInteger(entry.revision) || entry.revision < 0 || entry.revision > revision ||
          !text(entry.text) || changes.has(entry.eventId)) continue;
      changes.set(entry.eventId, entry);
    }
  }
  return Object.freeze([...changes.values()].sort((a, b) => a.revision - b.revision)
    .slice(-5).map(entry => text(entry.text)));
}

const targets = new Set(['class', 'route', 'card', 'choice', 'setup', 'encounter', 'risk', 'result', 'action']);
function inspect(item, zh) {
  if (!visible(item) || !targets.has(item.kind) || !text(item.name) ||
      (item.kind === 'result' && item.revealed !== true)) return [];
  const stat = (label, value) => Number.isSafeInteger(value) && value >= 0 ? label + value : '';
  return [
    text(item.name), stat(zh ? '费用 ' : 'Cost ', item.cost), stat(zh ? '锻级 ' : 'Forge ', item.forge),
    item.loaned === true && (zh ? '已借出' : 'On loan'), text(item.detail), text(item.target), text(item.reason),
  ].filter(Boolean);
}

// scene={runId,...}; scene/objective/publicRoute/hints each accept public
// {kind:'scene'|'objective'|'route'|'hint',text} records. The host supplies
// aim as selected. Match previews to both the inspected control and revision.
export function contextModel({ host, scene, objective, publicRoute, selected, hover, focus,
  forecast, committedLog, hints, locale, revision }) {
  if (!Object.hasOwn(hosts, host)) throw new RangeError('Unknown context host');
  const zh = locale === 'zh-CN' || locale === 'zh';
  const [leftTitle, fallback, rightTitle, guidance] = hosts[host][zh ? 0 : 1];
  const left = [...lines(scene, 'scene'), ...lines(objective, 'objective'), ...lines(publicRoute, 'route')];
  if (!left.length || host === 'index') left.push(fallback);
  const right = [];
  let source = 'static';
  for (const [mark, item] of [['selected', selected], ['focus', focus], ['hover', hover]]) {
    const details = inspect(item, zh);
    if (!details.length) continue;
    source = mark;
    right.push(...details);
    if (key(item.key) && forecast?.key === item.key && Number.isSafeInteger(revision) &&
        forecast.revision === revision) right.push(...lines(forecast, 'forecast'));
    break;
  }
  right.push(...lines(hints, 'hint'));
  if (!right.length || host === 'index') right.push(guidance);
  return Object.freeze({
    host, revision: Number.isSafeInteger(revision) ? revision : null,
    left: Object.freeze({ title: leftTitle, lines: Object.freeze(left) }),
    right: Object.freeze({ title: rightTitle, source, lines: Object.freeze(right),
      logTitle: zh ? '最近变化' : 'Recent changes', log: recent(committedLog, scene?.runId, revision) }),
  });
}
