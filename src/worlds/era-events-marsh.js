import { MARSH_CLIMB_EVENTS } from './climb-events-marsh.js';
import { line, retain } from './era-event-copy.js';

const intros = {
  'second-passenger': line('One place remains on the plank, but a passenger is still waiting in the water. Buy a passage or help one side aboard.',
    '跳板只剩一个位置，水里却还有位乘客。买张票，还是帮一方登船？'),
  'two-timetables': line('Two lights call a ferry to opposite banks. Mend the signal or help one pilot.',
    '两盏灯同时报船，船却不在同一边。修信号，还是替一边领航？'),
  'mirror-practice': line('The pupil lowers the shield. The pupil in the glass does not. Will you take the next turn?',
    '学生放下了盾，镜里的学生还举着。你要接着练吗？'),
  'sunken-case': line('The case is underwater, but its bandages are dry. Pull the knot loose or pay the marked price.',
    '匣子沉在水下，里面的药布却是干的。拉开绳结，还是按标价买？'),
};

export const MARSH_ERA_EVENTS = MARSH_CLIMB_EVENTS.map(source => retain(source, intros[source.id]));
