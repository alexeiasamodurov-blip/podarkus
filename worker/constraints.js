import data from './question-rules.json' with { type: 'json' };

// These rules can only reject ideas. No product names or prices are supplied by the server.
const norm = text => text.toLowerCase().replaceAll('ё','е').replace(/[—–]/g,'-').replace(/\s+/g,' ').trim();
const escape = text => text.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
const word = '[\\p{L}\\p{N}_]';
const boundary = `(?:(?<!${word})(?=${word})|(?<=${word})(?!${word}))`;
const rx = (source, flags = '') => new RegExp(source.replaceAll('\\b',boundary).replaceAll('\\w',word), 'u'+flags);
// Literal keyword lookup avoids compiling thousands of Unicode regexes on a cold start.
const wordBefore = /[\p{L}\p{N}_]$/u, wordAfter = /^[\p{L}\p{N}_]/u;
const aliasRx = alias => {
  const value = norm(alias), prefix = value.endsWith('*'), needle = value.replace(/\*+$/,'');
  const exec = text => {
    let index = text.indexOf(needle);
    while (index !== -1) {
      if (!wordBefore.test(text.slice(0,index)) && (prefix || !wordAfter.test(text.slice(index+needle.length)))) return {index};
      index = text.indexOf(needle,index+1);
    }
    return null;
  };
  return {exec, test:text=>exec(text)!==null};
};
const negativeRx = rx(data.negative_pattern);
const noExclusionRx = rx(data.no_exclusion_pattern, 'g');
const aliases = data.aliases.map(([category, alias]) => [category,aliasRx(alias)]);
const exclusionAliases = data.exclusion_aliases.map(([id,alias]) => [id,aliasRx(alias)]);
const ignored = new Set(data.ignore_words);
const sorted = values => [...values].sort();
const intersects = (values, set) => values.some(value=>set.has(value));

export function validate(payload) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) throw new Error('Ожидается заполненная анкета.');
  const a = {};
  for (const [name,maximum] of [['recipient',100],['occasion',100],['style',30],['exclude',1500],['interests',2000]]) {
    const value = payload[name] === undefined && name === 'exclude' ? '' : payload[name];
    if (typeof value !== 'string' || [...value].length > maximum || (name !== 'exclude' && !value.trim())) throw new Error('Проверьте ответы: обязательные поля не должны быть пустыми или слишком длинными.');
    a[name] = value.trim();
  }
  for (const name of ['recipient','occasion','style']) {
    if (!data.options[name].includes(a[name])) throw Error('Invalid option');
  }
  if (!['string','number'].includes(typeof payload.budget) || !/^[0-9]{1,8}$/.test(String(payload.budget)) || Number(payload.budget)<1 || Number(payload.budget)>10000000) throw new Error('Укажите бюджет целым числом от 1 до 10 000 000 ₽.');
  a.budget = Number(payload.budget);
  const codes = payload.exclude_codes === undefined ? [] : payload.exclude_codes;
  if (!Array.isArray(codes) || codes.length>30 || codes.some(code=>typeof code!=='string')) throw new Error('Проверьте выбранные ограничения.');
  if (codes.some(code=>!Object.hasOwn(data.rule_labels,code))) throw new Error('Неизвестное ограничение.');
  a.exclude_codes = codes;
  a.gift_kind = payload.gift_kind === undefined ? 'any' : payload.gift_kind;
  if (!['any','item','experience'].includes(a.gift_kind)) throw new Error('Выберите вещь, впечатление или любой формат подарка.');
  a.age_group = payload.age_group === undefined ? 'unknown' : payload.age_group;
  if (typeof a.age_group !== 'string' || !data.options.age_group.includes(a.age_group)) throw new Error('Выберите возрастную категорию или вариант «Не знаю».');
  return a;
}

export function restrictionsFor(a) {
  const positive=new Set(), negative=new Set();
  for (const clause of norm(a.interests).split(rx('[,;.!?\\n]|\\b(?:но|зато|однако)\\b'))) {
    const neg=negativeRx.exec(clause);
    for (const [category,pattern] of aliases) {
      const match=pattern.exec(clause);
      if (match) (neg && neg.index<match.index ? negative : positive).add(category);
    }
  }
  for (const category of negative) positive.delete(category);
  const restrictions=norm(a.exclude || '').replace(noExclusionRx,''), ruleIds=new Set(a.exclude_codes);
  for (const [id,pattern] of exclusionAliases) if (pattern.test(restrictions)) ruleIds.add(id);
  const blocks=new Set(data.blocks.filter(([id])=>ruleIds.has(id)).map(([,block])=>block));
  const blockedTags=new Set([...negative,...[...blocks].filter(b=>b.startsWith('tag:')).map(b=>b.slice(4))]);
  const blockedFlags=new Set([...blocks].filter(b=>!b.startsWith('tag:')));
  const tokenPatterns=(restrictions.match(/[а-яa-z]{4,}/g)||[]).filter(t=>!ignored.has(t)).map(t=>rx('(?<!\\w)'+escape(t.slice(0,t.length>5?5:4))+'\\w*'));
  return {
    recognized_interests: sorted(positive).map(t=>data.labels[t]),
    negative_interests: sorted(negative).map(t=>data.labels[t]),
    applied_exclusions: sorted(ruleIds).map(id=>data.rule_labels[id]),
    warnings: restrictions || ruleIds.size ? ['Перед покупкой уточните состав и материалы у продавца. ИИ может упустить важные детали.'] : [],
    allows(title, tags, flags, kind) {
      if (['child','teen'].includes(a.age_group) && (flags.has('knife') || flags.has('needle'))) return false;
      if (a.gift_kind !== 'any' && a.gift_kind !== kind) return false;
      if (a.gift_kind === 'item' && (flags.has('experience') || flags.has('certificate'))) return false;
      if (intersects([...tags],blockedTags) || intersects([...flags],blockedFlags)) return false;
      return !tokenPatterns.some(pattern=>pattern.test(norm(title)));
    }
  };
}
