// Document lens: how the shared map, sky and 3D views read a document (any format) and its analysis state.
// A lens answers per node: brightness tone, status light, red spark, labels, skill level and perk card.
const { entryOf, haloState, openCount, branchStats, subtreeIds, playerLevel, excerpt, topicColors, HALO_COLORS, STATUS_LABEL } = require('./model');

// What the perk card says about one section.
function perkInfo(nodes, state, id) {
  const n = nodes.find(x => x.id === id);
  if (!n) return null;
  const e = entryOf(state, id);
  const h = haloState(e);
  const qs = e?.questions || [];
  const done = qs.filter(q => q.done).length;
  const parent = nodes.find(x => x.id === n.parentId);
  return {
    title: n.title,
    rank: qs.length ? `Rank <b>${done}/${qs.length}</b>` : { green: 'Unlocked', amber: 'In progress', red: 'Locked', grey: 'Not analyzed' }[h],
    state: h === 'green' ? 'UNLOCKED' : h === 'grey' ? 'NOT ANALYZED' : `${qs.length - done} OPEN`,
    desc: e?.summary || excerpt(n.body, 200) || 'No text in this section yet.',
    req: parent && parent.id !== '#root' ? `Requires ${parent.title}` : n.id === '#root' ? 'The whole document' : 'Topic',
  };
}

function createDocLens(nodes, state, local = []) {
  const tone = id => haloState(entryOf(state, id));
  const open = id => openCount(entryOf(state, id));
  return {
    tone,
    led: id => HALO_COLORS[tone(id)],
    ember: id => open(id) > 0,
    label: id => STATUS_LABEL[tone(id)],
    meta: n => (n.tag
      ? [n.tag, open(n.id) ? `${open(n.id)} Q` : ''].filter(Boolean).join(' · ')
      : [STATUS_LABEL[tone(n.id)].toUpperCase(), open(n.id) ? `${open(n.id)} OPEN Q` : '', n.childCount ? `${n.childCount} SUB` : ''].filter(Boolean).join(' · ')),
    tip: n => `${n.title} · ${STATUS_LABEL[tone(n.id)]} · ${n.tag ? n.tag.toLowerCase() : `${n.words} words`}`,
    aria: n => `${n.title}. ${STATUS_LABEL[tone(n.id)]}${open(n.id) ? `. ${open(n.id)} open questions` : ''}${n.childCount ? `. ${n.childCount} child sections` : ''}`,
    colors: () => topicColors(nodes),
    skill: id => branchStats(state, subtreeIds(nodes, id)),
    perk: id => perkInfo(nodes, state, id),
    hud: () => {
      const doc = branchStats(state, nodes.map(n => n.id));
      const lv = playerLevel(doc.completion);
      return { topLabel: 'OPEN QUESTIONS', top: doc.open, levelLabel: 'LEVEL', level: lv.level, next: lv.next, right: `Reviewed ${doc.green} / ${doc.sections}`, title: nodes[0]?.title || '' };
    },
    links: () => [...local, ...(state?.links || [])],
  };
}

module.exports = { createDocLens, perkInfo };
