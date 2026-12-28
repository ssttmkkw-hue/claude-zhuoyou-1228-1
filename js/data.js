/* 静态数据：身份、角色、人格参数、平衡参数 */
(function (root) {
  const NS = root.NianShou = root.NianShou || {};
  NS.data = {
    N: 7,
    ROUNDS: 3,
    roles: {
      zao: { name: '灶婆', limit: 2, pick: 2, nights: [1, 3], desc: '第 1、3 夜选另外两人，得知两人中是否至少有一只年兽。' },
      geng: { name: '更夫', limit: 2, pick: 2, nights: [1, 2, 3], desc: '每夜选另外两人，得知两人中当夜是否有人出门。' },
      zhang: { name: '账房', limit: 2, pick: 3, nights: [1], desc: '第 1 夜自动得到三个名字，其中恰有一只年兽。' },
      men: { name: '门神', limit: 1, pick: 1, nights: [1, 2, 3], desc: '每夜守护另一人，被守者当夜不会丢福；不能连续两夜守同一人。门神永远清醒。' },
      beast: { name: '年兽', limit: 2, pick: 1, nights: [1, 2, 3], desc: '你与同伴互相认识。每夜共同决定偷谁的福字，或收手栽赃。' }
    },
    villagerRoles: ['zao', 'geng', 'zhang', 'men'],
    pool: ['zao', 'zao', 'geng', 'geng', 'zhang', 'zhang', 'men'],
    /* 年景：每局一种，都是公开规则。random 由种子决定 */
    years: {
      plain: { name: '平常年', desc: '没有特别的规矩。' },
      snow: { name: '瑞雪年', desc: '雪地留脚印：每天天亮，公布昨夜有几人出过门（动手的年兽和守人的门神，最多两行）。' },
      dream: { name: '托梦年', desc: '第二天天亮，土地公托梦，当众念出三个名字，其中至少有一只年兽，绝无虚言。' },
      fog: { name: '大雾年', desc: '贴红符改为匿名投票：只公布各人得票数，不公布谁投了谁。' },
      wine: { name: '酒香年', drunk: 3, desc: '今年酒好，醉倒了三位村民；到第三夜酒都醒了，当夜的消息不再出错。可谁也说不准自己前两夜醉没醉过。' }
    },
    nightName: ['', '头一夜', '第二夜', '第三夜'],
    dayName: ['', '第一天', '第二天', '第三天'],
    /* temp：抽样温度；bias：直觉偏差倍率；read：从投票与指认中读关系的力度；plan：夜间按信息量选人、终审按两人组合选人、年兽挑清醒的人下手；lore：动用自我对局练出的察言观色的力度，0 为不用，1 为全用；look：年兽开口、投票前整套推演的力度 */
    difficulties: {
      easy: { name: '新手', temp: 1.2, read: 0, plan: false, bias: 1, desc: '常看走眼，不读投票。' },
      normal: { name: '普通', temp: 0.6, read: 0.6, plan: true, bias: 1, desc: '会推理，也会凭直觉。' },
      hard: { name: '高手', temp: 0.25, read: 1, plan: true, bias: 0.4, desc: '少犯错，投票和指认都看在眼里。' },
      master: { name: '宗师', temp: 0.15, read: 1, plan: true, bias: 0.2, lore: 0.35, look: 4, desc: '从上万局自我对局里练出的眼力，最难骗，也最会骗。' }
    },
    /* bias：偏差倍率；follow：跟票；min/max：每次声明数；threshold：怀疑阈值加成；ask：质问倾向 */
    chars: [
      { key: 'chen', name: '铁算盘陈叔', short: '陈叔', face: '算', color: '#8a5a2b', trait: '讲证据，少跟票', bias: 0.5, follow: 0.01, min: 2, max: 3, threshold: 0, ask: 0, abstain: true },
      { key: 'liu', name: '刘婶', short: '刘婶', face: '婶', color: '#a23b5c', trait: '爱凭直觉', bias: 2, follow: 0.03, min: 1, max: 3, threshold: 0, ask: 0, abstain: true },
      { key: 'man', name: '秀才小满', short: '小满', face: '秀', color: '#3b6ea2', trait: '话多，爱推演', bias: 1, follow: 0.03, min: 3, max: 3, threshold: 0, ask: 0.1, abstain: true },
      { key: 'mang', name: '猎户阿莽', short: '阿莽', face: '猎', color: '#4f7a3a', trait: '冲动，从不弃票', bias: 1, follow: 0.04, min: 1, max: 2, threshold: 0, ask: 0, abstain: false },
      { key: 'feng', name: '糖人冯', short: '老冯', face: '糖', color: '#b3701a', trait: '和事佬', bias: 1, follow: 0.03, min: 1, max: 3, threshold: 0.1, ask: 0, abstain: true },
      { key: 'he', name: '何寡言', short: '寡言', face: '寡', color: '#5b6270', trait: '话少', bias: 1, follow: 0.02, min: 1, max: 1, threshold: 0, ask: -0.2, abstain: true },
      { key: 'dou', name: '小豆子', short: '小豆子', face: '豆', color: '#7a4fa0', trait: '心直口快，爱追问', bias: 1, follow: 0.03, min: 2, max: 3, threshold: 0, ask: 0.6, abstain: true }
    ],
    /* 平衡参数，以全 AI 对局年兽胜率约五成为准。guile、cut：年兽投票避嫌、切割同伴的力度；bond：公开举动对「两人同伙」的似然比 */
    tuning: { hold: 0.10, selfHarm: 0.07, bias: 0.15, bus: 0.15, busVote: 0.5, busVoteMaster: 0.85,
      silence: 0.25, guile: 5, cut: 3, joint: 0.5, bond: { vote: 0.65, noVote: 1.06, suspect: 0.85, trust: 1.05 },
      /* 平安夜的似然：hold 收手，block 门神恰好守中村民，blockBeast 守中的是年兽（苦肉计才会发生） */
      quiet: { hold: 0.1, block: 0.13, blockBeast: 0.02 },
      /* sham：年兽假装认醉的几率。lie：年兽编的消息牵涉同伴 / 不牵涉同伴时的似然比，取自对局统计 */
      lie: { zao0: [2, 0.5], zao1: [1, 1], geng0: [1.6, 0.7], geng1: [1, 1], zhang: [1.1, 0.9], men: [0.5, 1.1] },
      sham: 0.15 },
    suspectReasons: ['flip', 'noability', 'clash', 'crowd', 'mine', 'report', 'peace', 'misvote', 'norole', 'nosteps', 'dream', 'gut'],
    trustReasons: ['sealrob', 'stepclear', 'guarded', 'robbed', 'mineNo', 'reportNo', 'gutTrust'],
    reasonName: {
      flip: '前后说法不一', noability: '那夜本不该有消息', clash: '两份消息互相矛盾', crowd: '这个身份报的人太多',
      mine: '我的消息指向此人', report: '别人的消息指向此人', peace: '贴符之后一夜平安', norole: '一直没报身份', misvote: '投票贴错了好人', nosteps: '雪地脚印对不上', dream: '土地公托梦点了名', gut: '只是直觉',
      sealrob: '贴着红符时仍有人丢福', stepclear: '贴符那夜年兽仍出了门', guarded: '有门神守着，那夜没丢福', robbed: '丢过福字', mineNo: '我查过是干净的', reportNo: '有人查过是干净的', gutTrust: '只是直觉'
    },
    topicName: { role: '你是什么身份', flip: '为何前后说法不一', info: '你那夜的消息呢', vote: '为何投那一票', plain: '说说你的看法' }
  };
})(typeof window !== 'undefined' ? window : globalThis);
