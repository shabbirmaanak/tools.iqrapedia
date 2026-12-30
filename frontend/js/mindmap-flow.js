/* Workflows: boxes placed anywhere, joined by arrows. A workflow is stored like
   a mind map whose boxes all sit directly under an unseen root and carry x and y
   (their centre), so styling, saving, sharing and files work the same way. */
const Flow = (() => {
  /* Boxes in reading order, and the row each belongs to. Arrows that loop back are left out of the rows. */
  function read(map) {
    const ids = map.root.ch.map(n => n.id), out = new Map(ids.map(i => [i, []])), into = new Map(ids.map(i => [i, []])), mark = {}, order = [];
    map.rel.forEach(r => { if (out.has(r.a) && out.has(r.b)) out.get(r.a).push(r.b); });
    const forward = [];
    const visit = i => { mark[i] = 1; for (const j of [...out.get(i)].reverse()) { if (mark[j] === 1) continue; forward.push([i, j]); if (!mark[j]) visit(j); } mark[i] = 2; order.unshift(i); };
    const entered = new Set(map.rel.map(r => r.b));
    const starts = ids.filter(i => !entered.has(i)), rest = ids.filter(i => entered.has(i));
    for (const i of starts) if (!mark[i]) { const before = order.splice(0); visit(i); order.unshift(...before); }
    for (const i of rest) if (!mark[i]) { const before = order.splice(0); visit(i); order.unshift(...before); }
    forward.forEach(([a, b]) => into.get(b).push(a));
    // A box can be reached from a start read later, so rows settle by repeating.
    const row = Object.fromEntries(ids.map(i => [i, 0]));
    for (let k = 0, moved = true; moved && k < ids.length; k++) { moved = false; for (const [a, b] of forward) if (row[b] < row[a] + 1) { row[b] = row[a] + 1; moved = true; } }
    return { order, row, into, out };
  }

  /* Places every box in rows (or columns) with no overlaps. size(id) gives [w, h]. */
  function tidy(map, size) {
    const { order, row, into, out } = read(map), flat = map.dir !== 'down', across = i => size(i)[flat ? 1 : 0], along = i => size(i)[flat ? 0 : 1];
    const rows = []; order.forEach(i => (rows[row[i]] ||= []).push(i));
    const at = {}, gap = flat ? 30 : 44; let depth = 0;
    for (const list of rows.filter(Boolean)) {
      const want = i => { const p = into.get(i).filter(j => at[j] !== undefined); if (!p.length) return 0; return p.reduce((s, j) => { const kids = out.get(j).filter(k => row[k] === row[i]); return s + at[j] + (kids.indexOf(i) - (kids.length - 1) / 2) * (across(i) + gap); }, 0) / p.length; };
      const goal = new Map(list.map(i => [i, want(i)])), line = [...list].sort((a, b) => goal.get(a) - goal.get(b)); let end = -1e9;
      for (const i of line) { at[i] = Math.max(goal.get(i), end + gap + across(i) / 2); end = at[i] + across(i) / 2; }
      const shift = line.reduce((s, i) => s + goal.get(i) - at[i], 0) / line.length, thick = Math.max(...list.map(along));
      for (const i of line) { at[i] += shift; const n = map.root.ch.find(x => x.id === i), a = Math.round(at[i]), d = Math.round(depth + thick / 2); if (flat) { n.x = map.dir === 'left' ? -d : d; n.y = a; } else { n.x = a; n.y = d; } }
      depth += thick + (flat ? 96 : 70);
    }
  }

  /* The points an arrow passes through between two boxes. */
  function points(a, b, dir, decision, all) {
    const ax = a.x + a.w / 2, ay = a.y + a.h / 2, bx = b.x + b.w / 2, by = b.y + b.h / 2, right = a.x + a.w, foot = a.y + a.h;
    const below = b.y >= foot + 14, beside = b.x >= right + 14 ? 1 : b.x + b.w <= a.x - 14 ? -1 : 0;
    const down = () => { if (decision && Math.abs(bx - ax) > a.w / 2 + 8) return [[bx > ax ? right : a.x, ay], [bx, ay], [bx, b.y]]; const m = foot + Math.min(18, (b.y - foot) / 2); return [[ax, foot], [ax, m], [bx, m], [bx, b.y]]; };
    const flat = s => { const x1 = s > 0 ? right : a.x, x2 = s > 0 ? b.x : b.x + b.w, m = x1 + Math.max(-22, Math.min(22, (x2 - x1) / 2)); return [[x1, ay], [m, ay], [m, by], [x2, by]]; };
    if (dir === 'down' ? below : below && !beside) return down();
    if (dir !== 'down' && beside === (dir === 'left' ? 1 : -1)) {
      // Going back in a sideways workflow: underneath everything in between.
      let low = Math.max(foot, b.y + b.h); const from = Math.min(a.x, b.x), to = Math.max(right, b.x + b.w); for (const q of all) if (q.x < to && q.x + q.w > from) low = Math.max(low, q.y + q.h); low += 30;
      return [[ax, foot], [ax, low], [bx, low], [bx, b.y + b.h]];
    }
    if (beside && !(dir === 'down' && by < ay - a.h)) return flat(beside);
    // Going back up: round the outside of everything in between.
    let lane = 0; for (const q of all) if (q.y < foot && q.y + q.h > b.y) lane = Math.max(lane, q.x + q.w - right); lane += right + 30;
    return [[right, ay], [lane, ay], [lane, by], [b.x + b.w, by]];
  }

  function route(a, b, { dir, line, decision, all }) {
    let p = points(a, b, dir, decision, all).filter((q, i, l) => !i || Math.hypot(q[0] - l[i - 1][0], q[1] - l[i - 1][1]) > .5);
    p = p.filter((q, i) => !i || i === p.length - 1 || !(p[i - 1][0] === q[0] && q[0] === p[i + 1][0] || p[i - 1][1] === q[1] && q[1] === p[i + 1][1]));
    if (p.length < 2) p = [[a.x + a.w, a.y + a.h / 2], [b.x, b.y + b.h / 2]];
    const last = p.at(-1), prev = p.at(-2), first = p[0], turn = (from, to) => Math.atan2(to[1] - from[1], to[0] - from[0]);
    let d = `M${first}`, mid, angle = turn(prev, last);
    if (line === 'straight' && p.length > 2) { d += `L${last}`; angle = turn(first, last); mid = [(first[0] + last[0]) / 2, (first[1] + last[1]) / 2]; p = [first, last]; }
    else if (line === 'curve' && p.length === 4 && Math.sign(p[1][0] - p[0][0] || p[1][1] - p[0][1]) === Math.sign(p[3][0] - p[2][0] || p[3][1] - p[2][1])) { d += `C${p[1]} ${p[2]} ${last}`; mid = [0, 1].map(k => (p[0][k] + 3 * p[1][k] + 3 * p[2][k] + p[3][k]) / 8); }
    else {
      for (let i = 1; i < p.length - 1; i++) { const [u, v, w] = [p[i - 1], p[i], p[i + 1]], r = Math.min(12, Math.hypot(v[0] - u[0], v[1] - u[1]) / 2, Math.hypot(w[0] - v[0], w[1] - v[1]) / 2), near = (from, to) => { const l = Math.hypot(to[0] - from[0], to[1] - from[1]) || 1; return [from[0] + (to[0] - from[0]) * r / l, from[1] + (to[1] - from[1]) * r / l]; }; d += `L${near(v, u)}Q${v} ${near(v, w)}`; }
      d += `L${last}`; let best = -2; for (let i = 1; i < p.length; i++) { const l = Math.hypot(p[i][0] - p[i - 1][0], p[i][1] - p[i - 1][1]); if (l > best + 1) { best = l; mid = [(p[i][0] + p[i - 1][0]) / 2, (p[i][1] + p[i - 1][1]) / 2]; } }
    }
    return { d, angle, end: last, mid, points: p };
  }

  /* A free place for a new box after `from`, in the direction the workflow grows. */
  function place(from, dir, w, h, all) {
    if (!from) return { x: 0, y: 0 };
    let x = from.x + from.w / 2, y = from.y + from.h / 2;
    if (dir === 'down') y += from.h / 2 + 70 + h / 2; else x += (dir === 'left' ? -1 : 1) * (from.w / 2 + 96 + w / 2);
    const taken = () => all.some(q => Math.abs(q.x + q.w / 2 - x) < (q.w + w) / 2 + 16 && Math.abs(q.y + q.h / 2 - y) < (q.h + h) / 2 + 16);
    for (let i = 0; taken() && i < 200; i++) if (dir === 'down') x += 40; else y += 30;
    return { x: Math.round(x), y: Math.round(y) };
  }
  return { read, tidy, route, place };
})();
