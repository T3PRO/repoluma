// Commit-graph lanes, like `git log --graph`: one column per line of development. Pure; unit tested.
// Input: commits newest first (topological order), each { h, p: [parent hashes] }.
// Output per row: the commit's column, which lanes run in from above and out below, merge joins and fork splits.
function firstFree(lanes, from = 0) {
  for (let i = from; i < lanes.length; i++) if (lanes[i] == null) return i;
  return Math.max(from, lanes.length);
}

function layoutLanes(commits) {
  const lanes = []; // lane → the hash it is waiting for
  const rows = [];
  let width = 0;
  for (const c of commits) {
    const above = lanes.map(x => x != null);
    let col = lanes.indexOf(c.h);
    const tip = col < 0; // nothing above leads here: a branch tip
    if (tip) { col = firstFree(lanes); lanes[col] = c.h; }
    const joins = [];
    for (let j = 0; j < lanes.length; j++) if (j !== col && lanes[j] === c.h) { joins.push(j); lanes[j] = null; }
    const forks = [];
    if (!c.p.length) lanes[col] = null;
    else {
      lanes[col] = c.p[0];
      for (const p of c.p.slice(1)) {
        let j = lanes.indexOf(p);
        if (j < 0) { j = firstFree(lanes, col + 1); lanes[j] = p; }
        forks.push(j);
      }
    }
    while (lanes.length && lanes[lanes.length - 1] == null) lanes.pop();
    const below = lanes.map(x => x != null);
    width = Math.max(width, above.length, below.length, col + 1);
    rows.push({ col, tip, above, below, joins, forks, merge: c.p.length > 1 });
  }
  return { rows, width };
}

module.exports = { layoutLanes };
